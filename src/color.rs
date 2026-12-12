//! Profils de couleur (ICC) des écrans. Windows range l'association d'un profil sous
//! l'instance du périphérique (clé de classe `{4d36e96e…}\00NN`), pas sous l'écran : un
//! dock MST ou un autre port crée une nouvelle instance au branchement, sans profil, et la
//! calibration est perdue. MonitorMG retient le profil choisi sous l'identité de l'écran
//! (`Screen::icc`, `icc_hdr`) et le réassocie quand Windows l'a oublié (`recolor`).
//!
//! API `ColorProfile*` de mscms (Windows 11, Windows 10 récents) : les seules qui gèrent le
//! HDR et qui répondent quand la couleur avancée est active (les fonctions `Wcs*` disent
//! alors « aucun profil »). Elles sont cherchées à l'exécution : liées à l'import, elles
//! empêcheraient MonitorMG de démarrer sur un Windows qui ne les a pas. Sans elles, pas de
//! profil de couleur. Portée utilisateur : aucun droit administrateur.
//!
//! La courbe de calibration d'un profil (VCGT, MS00) est appliquée par le chargeur de
//! Windows à l'ouverture de session ; sa tâche planifiée n'est exécutable que par les
//! administrateurs (« Accès refusé » pour un utilisateur). Une courbe MHC2 est appliquée
//! dès que le profil devient celui par défaut.

use crate::display::{Output, Res};
use crate::store::t;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use windows::core::{s, w, BOOL, HRESULT, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{LocalFree, HLOCAL, LUID};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32};
use windows::Win32::UI::ColorSystem::*;

/// Classe « écran » des profils et des périphériques (`CLASS_MONITOR`, « mntr »).
const MONITOR: u32 = u32::from_be_bytes(*b"mntr");

type GetDefault = unsafe extern "system" fn(WCS_PROFILE_MANAGEMENT_SCOPE, LUID, u32, COLORPROFILETYPE, COLORPROFILESUBTYPE, *mut PWSTR) -> HRESULT;
type GetScope = unsafe extern "system" fn(LUID, u32, *mut WCS_PROFILE_MANAGEMENT_SCOPE) -> HRESULT;
type Add = unsafe extern "system" fn(WCS_PROFILE_MANAGEMENT_SCOPE, PCWSTR, LUID, u32, BOOL, BOOL) -> HRESULT;

struct Api {
    get_default: GetDefault,
    get_scope: GetScope,
    add: Add,
}

fn api() -> Option<&'static Api> {
    static API: OnceLock<Option<Api>> = OnceLock::new();
    API.get_or_init(|| unsafe {
        let m = LoadLibraryExW(w!("mscms.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?;
        Some(Api {
            get_default: std::mem::transmute::<unsafe extern "system" fn() -> isize, GetDefault>(GetProcAddress(m, s!("ColorProfileGetDisplayDefault"))?),
            get_scope: std::mem::transmute::<unsafe extern "system" fn() -> isize, GetScope>(GetProcAddress(m, s!("ColorProfileGetDisplayUserScope"))?),
            add: std::mem::transmute::<unsafe extern "system" fn() -> isize, Add>(GetProcAddress(m, s!("ColorProfileAddDisplayAssociation"))?),
        })
    })
    .as_ref()
}

/// Windows sait-il gérer les profils de couleur par écran (API `ColorProfile*`) ?
pub fn available() -> bool {
    api().is_some()
}

fn subtype(hdr: bool) -> COLORPROFILESUBTYPE {
    if hdr {
        CPST_EXTENDED_DISPLAY_COLOR_MODE
    } else {
        CPST_STANDARD_DISPLAY_COLOR_MODE
    }
}

fn windows_dir() -> PathBuf {
    std::env::var_os("SystemRoot").map_or_else(|| PathBuf::from(r"C:\Windows"), PathBuf::from)
}

/// En-tête ICC d'un profil d'écran : signature « acsp » et classe « mntr ».
fn display_header(head: &[u8]) -> bool {
    head.len() >= 40 && head[12..16] == *b"mntr" && head[36..40] == *b"acsp"
}

fn is_display_profile(p: &Path) -> bool {
    let icc = p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("icc") || e.eq_ignore_ascii_case("icm"));
    let mut head = [0u8; 40];
    icc && fs::File::open(p).and_then(|mut f| f.read_exact(&mut head)).is_ok() && display_header(&head)
}

/// Profils d'écran installés dans le dossier des couleurs de Windows, par nom de fichier.
/// Lus à chaque rafraîchissement : quelques millisecondes, là où `EnumColorProfiles` en
/// prend plusieurs centaines.
pub fn installed() -> Vec<String> {
    let Ok(dir) = fs::read_dir(windows_dir().join(r"System32\spool\drivers\color")) else { return Vec::new() };
    let mut v: Vec<String> = dir.flatten().filter(|e| is_display_profile(&e.path())).filter_map(|e| e.file_name().into_string().ok()).collect();
    v.sort_by_key(|n| n.to_lowercase());
    v
}

/// Un profil plus lourd n'est pas un profil d'écran (quelques Ko à quelques Mo d'ordinaire).
const MAX_PROFILE: usize = 16 * 1024 * 1024;

/// Contenu d'un profil d'écran valide : en-tête ICC complet, classe « mntr », signature
/// « acsp », taille annoncée cohérente avec le fichier.
fn valid_profile(bytes: &[u8]) -> bool {
    let declared = bytes.get(..4).map_or(0, |b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize);
    bytes.len() >= 128 && bytes.len() <= MAX_PROFILE && display_header(bytes) && (128..=bytes.len()).contains(&declared)
}

/// Nom de fichier sûr pour le dossier des couleurs : sans chemin ni caractère interdit,
/// avec l'extension `.icc` ou `.icm` (`.icc` ajoutée au besoin), 100 caractères au plus.
fn file_name(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or_default();
    let clean: String = base.chars().filter(|c| !c.is_control() && !r#"<>:"/\|?*"#.contains(*c)).take(100).collect();
    let clean = clean.trim().trim_end_matches('.');
    let icc = Path::new(clean).extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("icc") || e.eq_ignore_ascii_case("icm"));
    match (clean.is_empty(), icc) {
        (true, _) => "Profil.icc".into(),
        (false, true) => clean.into(),
        (false, false) => format!("{clean}.icc"),
    }
}

/// `name`, ou « nom (2).icc », « nom (3).icc »… si le nom est déjà pris : un profil
/// installé n'est jamais remplacé.
fn free_name(name: &str, taken: impl Fn(&str) -> bool) -> Option<String> {
    if !taken(name) {
        return Some(name.into());
    }
    let p = Path::new(name);
    let (stem, ext) = (p.file_stem()?.to_str()?, p.extension()?.to_str()?);
    (2..100).map(|n| format!("{stem} ({n}).{ext}")).find(|n| !taken(n))
}

/// Installe le profil choisi dans la boîte « Ouvrir » (`views::pick_file`), comme `install`.
pub fn install_file(path: &Path) -> Res<String> {
    let bytes = crate::views::read_at_most(path, MAX_PROFILE)?.unwrap_or_default();
    install(&crate::views::file_name(path), &bytes)
}

/// Installe un profil d'écran dans le dossier des couleurs de Windows
/// (`InstallColorProfileW`, sans droits d'administrateur : les utilisateurs peuvent y
/// ajouter un fichier, pas en remplacer un). Renvoie le nom du fichier installé ; le même
/// profil déjà installé sous ce nom est repris tel quel.
pub fn install(raw_name: &str, bytes: &[u8]) -> Res<String> {
    if !valid_profile(bytes) {
        return Err(t("Ce fichier n'est pas un profil de couleur d'écran", "This file isn't a display color profile", "此文件不是显示器颜色配置文件").into());
    }
    let dir = windows_dir().join(r"System32\spool\drivers\color");
    let wanted = file_name(raw_name);
    if fs::read(dir.join(&wanted)).is_ok_and(|b| b == bytes) {
        return Ok(wanted);
    }
    let name = free_name(&wanted, |n| dir.join(n).exists()).ok_or(t("Trop de profils portent déjà ce nom", "Too many profiles already have this name", "同名的配置文件太多"))?;
    // InstallColorProfileW copie un fichier : celui-ci passe par un dossier temporaire.
    let tmp = std::env::temp_dir().join("MonitorMG-icc");
    fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let src = tmp.join(&name);
    fs::write(&src, bytes).map_err(|e| e.to_string())?;
    let ok = unsafe { InstallColorProfileW(PCWSTR::null(), &HSTRING::from(src.as_os_str())) }.as_bool();
    let err = windows::core::Error::from_thread().message();
    let _ = fs::remove_file(&src);
    if !ok || !installed().contains(&name) {
        return Err(tr!("Windows n'a pas installé le profil. {err}", "Windows didn't install the profile. {err}", "Windows 未能安装该配置文件。{err}"));
    }
    Ok(name)
}

/// Profil de couleur par défaut d'un écran pour le mode affiché (HDR ou SDR), dans la
/// portée que Windows applique (utilisateur ou système). `None` sans profil.
pub fn current(adapter: LUID, source: u32, hdr: bool) -> Option<String> {
    let a = api()?;
    unsafe {
        let mut scope = WCS_PROFILE_MANAGEMENT_SCOPE_SYSTEM_WIDE;
        (a.get_scope)(adapter, source, &mut scope).ok().ok()?;
        let mut p = PWSTR::null();
        (a.get_default)(scope, adapter, source, CPT_ICC, subtype(hdr), &mut p).ok().ok()?;
        let name = p.to_string().ok();
        LocalFree(Some(HLOCAL(p.0.cast())));
        name.filter(|n| !n.is_empty())
    }
}

/// Associe le profil installé `name` à l'écran et en fait son profil par défaut pour le
/// mode affiché, en portée utilisateur. Windows ne lit cette portée que si l'écran est
/// réglé sur « utiliser mes paramètres » : MonitorMG l'y met, comme la case du panneau
/// Gestion des couleurs.
pub fn assign(o: &Output, name: &str) -> Res<()> {
    let a = api().ok_or(t("Windows ne gère pas les profils de couleur par écran", "Windows doesn't manage color profiles per display", "此 Windows 版本不支持按显示器设置颜色配置文件"))?;
    let profile = HSTRING::from(name);
    unsafe {
        if !WcsSetUsePerUserProfiles(&HSTRING::from(o.device.as_str()), MONITOR, true).as_bool() {
            return Err(windows::core::Error::from_thread().message());
        }
        (a.add)(WCS_PROFILE_MANAGEMENT_SCOPE_CURRENT_USER, PCWSTR(profile.as_ptr()), o.adapter, o.source, true.into(), o.hdr.into())
            .ok()
            .map_err(|e| e.message())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_display_profiles_are_listed() {
        let mut head = [0u8; 40];
        head[12..16].copy_from_slice(b"mntr");
        head[36..40].copy_from_slice(b"acsp");
        assert!(display_header(&head));
        head[12..16].copy_from_slice(b"prtr");
        assert!(!display_header(&head));
        assert!(!display_header(b"mntr"));
        assert_eq!(MONITOR, 0x6D6E_7472);
    }

    #[test]
    fn imported_profiles_are_checked_and_never_replace_another() {
        // Profil minimal : taille annoncée, classe « mntr », signature « acsp ».
        let mut icc = vec![0u8; 200];
        icc[..4].copy_from_slice(&200u32.to_be_bytes());
        icc[12..16].copy_from_slice(b"mntr");
        icc[36..40].copy_from_slice(b"acsp");
        assert!(valid_profile(&icc));
        let mut printer = icc.clone();
        printer[12..16].copy_from_slice(b"prtr");
        assert!(!valid_profile(&printer));
        let mut lying = icc.clone();
        lying[..4].copy_from_slice(&5000u32.to_be_bytes());
        assert!(!valid_profile(&lying));
        assert!(!valid_profile(&icc[..100]));
        // Noms : pas de chemin, pas de caractère interdit, toujours .icc ou .icm.
        assert_eq!(file_name(r"C:\Users\x\AORUS FO32U2.icm"), "AORUS FO32U2.icm");
        assert_eq!(file_name("../../evil?.ICC"), "evil.ICC");
        assert_eq!(file_name("calibration"), "calibration.icc");
        assert_eq!(file_name("profil.txt"), "profil.txt.icc");
        assert_eq!(file_name(" ..\t"), "Profil.icc");
        // Nom déjà pris : un numéro, jamais de remplacement.
        let taken = ["a.icc", "a (2).icc"];
        assert_eq!(free_name("b.icc", |n| taken.contains(&n)).as_deref(), Some("b.icc"));
        assert_eq!(free_name("a.icc", |n| taken.contains(&n)).as_deref(), Some("a (3).icc"));
        assert_eq!(free_name("a.icc", |_| true), None);
    }

    /// Lecture seule : profils installés et profil actuel de chaque écran actif.
    #[test]
    fn live_profiles_are_read() {
        if std::env::var_os("CI").is_some() {
            return;
        }
        let t = std::time::Instant::now();
        let list = installed();
        println!("profils d'écran installés ({:?}) : {list:?}", t.elapsed());
        assert!(list.iter().all(|n| is_display_profile(&windows_dir().join(r"System32\spool\drivers\color").join(n))));
        for o in crate::display::outputs().unwrap() {
            println!("{} hdr={} {} : {:?}", o.key, o.hdr, o.device, current(o.adapter, o.source, o.hdr));
            assert!(!o.device.is_empty());
        }
    }
}

