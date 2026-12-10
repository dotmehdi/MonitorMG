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

use crate::display::{Output, Res};
use crate::store::t;
use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::{fs, process::Command};
use windows::core::{s, w, BOOL, HRESULT, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{LocalFree, HLOCAL, LUID};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32};
use windows::Win32::System::Threading::CREATE_NO_WINDOW;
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
/// Gestion des couleurs. Le chargeur de calibration de Windows est ensuite relancé : il ne
/// tourne sinon qu'à l'ouverture de session, et la courbe d'un profil (VCGT) attendrait.
pub fn assign(o: &Output, name: &str) -> Res<()> {
    let a = api().ok_or(t("Windows ne gère pas les profils de couleur par écran", "Windows doesn't manage color profiles per display"))?;
    let profile = HSTRING::from(name);
    unsafe {
        if !WcsSetUsePerUserProfiles(&HSTRING::from(o.device.as_str()), MONITOR, true).as_bool() {
            return Err(windows::core::Error::from_thread().message());
        }
        (a.add)(WCS_PROFILE_MANAGEMENT_SCOPE_CURRENT_USER, PCWSTR(profile.as_ptr()), o.adapter, o.source, true.into(), o.hdr.into())
            .ok()
            .map_err(|e| e.message())?;
    }
    // Tâche de Windows exécutable sans élévation ; un échec ne défait pas l'association.
    let _ = Command::new(windows_dir().join(r"System32\schtasks.exe"))
        .args(["/run", "/tn", r"\Microsoft\Windows\WindowsColorSystem\Calibration Loader"])
        .creation_flags(CREATE_NO_WINDOW.0)
        .spawn();
    Ok(())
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
