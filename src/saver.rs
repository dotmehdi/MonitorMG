//! Économiseur d'écran : les réglages de Windows (actif, délai, écran de connexion à la
//! reprise, économiseur choisi), une bibliothèque, et le mode plein écran de MonitorMG.
//!
//! Windows lance l'économiseur choisi (`SCRNSAVE.EXE`, un programme en `.scr`) avec `/s`
//! après le délai d'inactivité. Les économiseurs de MonitorMG sont des pages animées
//! (`ui/savers.js`) : `MonitorMG.scr`, lien vers l'exécutable posé à côté de lui (une copie
//! si le disque ne sait pas faire de lien), les affiche plein écran sur chaque écran, avec
//! les réglages enregistrés, et quitte au premier mouvement de souris ou à la première
//! touche. La bibliothèque réunit ceux de MonitorMG, ceux de Windows (System32) et les
//! `.scr` ajoutés par l'utilisateur, copiés dans le dossier des données avec leurs crédits.

use super::*;
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};
use windows::core::HSTRING;
use windows::Win32::System::Registry::*;

/// Économiseurs de MonitorMG : identifiant (celui de `ui/savers.js`), nom français, anglais.
pub(crate) const BUILTINS: [(&str, &str, &str, &str); 6] = [
    ("logo", "Logo rebondissant", "Bouncing logo", "弹跳徽标"),
    ("stars", "Champ d'étoiles", "Starfield", "星空"),
    ("polygons", "Polygones", "Polygons", "多边形"),
    ("rain", "Pluie de caractères", "Character rain", "字符雨"),
    ("life", "Jeu de la vie", "Game of Life", "生命游戏"),
    ("clock", "Horloge", "Clock", "时钟"),
];

/// Économiseurs fournis avec Windows : fichier, nom français, anglais. Un autre `.scr` du
/// dossier System32 garde le nom de son fichier.
const WINDOWS_NAMES: [(&str, &str, &str, &str); 6] = [
    ("scrnsave.scr", "Vide", "Blank", "空白"),
    ("bubbles.scr", "Bulles", "Bubbles", "气泡"),
    ("mystify.scr", "Mystify", "Mystify", "变幻线"),
    ("ribbons.scr", "Rubans", "Ribbons", "彩带"),
    ("sstext3d.scr", "Texte 3D", "3D Text", "三维文字"),
    ("photoscreensaver.scr", "Photos", "Photos", "照片"),
];

const DESKTOP: &str = r"Control Panel\Desktop";
const POLICY: &str = r"Software\Policies\Microsoft\Windows\Control Panel\Desktop";
/// Un `.scr` ajouté pèse rarement plus de quelques Mo ; au-delà, ce n'en est pas un.
const MAX_SCR: usize = 64 * 1024 * 1024;
/// Réglages d'un économiseur, image du logo comprise (en data URL).
const MAX_OPTIONS: usize = 400 * 1024;

/// Économiseur ajouté par l'utilisateur, avec ses crédits.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct Item {
    pub id: String,
    pub name: String,
    pub author: String,
    /// Site de l'auteur ou page d'où vient l'économiseur.
    pub url: String,
    /// Nom du fichier dans le dossier de la bibliothèque.
    pub file: String,
}

/// Ce que MonitorMG garde de l'économiseur : le sien et ses réglages, la bibliothèque, et
/// le dernier choisi, rétabli quand l'économiseur est réactivé.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct Saver {
    pub builtin: String,
    /// Réglages de chaque économiseur de MonitorMG, tels que l'interface les envoie.
    pub options: BTreeMap<String, serde_json::Value>,
    pub library: Vec<Item>,
    /// « builtin:logo », « windows:bubbles.scr » ou « user:<id> ».
    pub chosen: String,
}

impl Saver {
    /// Valeurs dans les bornes : économiseur connu, réglages en objets de taille raisonnable.
    pub fn checked(mut self) -> Self {
        if !BUILTINS.iter().any(|b| b.0 == self.builtin) {
            self.builtin = BUILTINS[0].0.into();
        }
        self.options.retain(|k, v| BUILTINS.iter().any(|b| b.0 == k) && v.is_object() && v.to_string().len() <= MAX_OPTIONS);
        self.library.retain(|i| !i.id.is_empty() && safe_file(&i.file));
        self
    }
}

/// Réglages de Windows et bibliothèque, pour la page Économiseur d'écran.
#[derive(Serialize)]
pub struct View {
    pub active: bool,
    /// Délai d'inactivité, en secondes.
    pub timeout: u32,
    /// Écran de connexion à la reprise.
    pub secure: bool,
    /// Réglages imposés par une stratégie de groupe : Windows ignore les nôtres.
    pub managed: bool,
    /// Économiseur choisi dans Windows (même forme que `Saver::chosen`), « other:<chemin> »
    /// s'il n'est pas dans la bibliothèque, vide s'il n'y en a pas.
    pub current: String,
    pub builtin: String,
    pub options: BTreeMap<String, serde_json::Value>,
    /// Économiseurs de Windows : fichier, nom.
    pub windows: Vec<(String, String)>,
    pub library: Vec<Item>,
}

fn wide(s: &str) -> HSTRING {
    HSTRING::from(s)
}

/// Valeur texte du registre, sous HKCU.
fn reg_text(key: &str, value: &str) -> Option<String> {
    let mut buf = [0u16; 520];
    let mut size = std::mem::size_of_val(&buf) as u32;
    unsafe { RegGetValueW(HKEY_CURRENT_USER, &wide(key), &wide(value), RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut size)) }.ok().ok()?;
    Some(display::wstr(&buf))
}

fn spi_get(action: SYSTEM_PARAMETERS_INFO_ACTION) -> u32 {
    let mut v = 0u32;
    let _ = unsafe { SystemParametersInfoW(action, 0, Some((&mut v as *mut u32).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)) };
    v
}

fn spi_set(action: SYSTEM_PARAMETERS_INFO_ACTION, value: u32) -> Res<()> {
    unsafe { SystemParametersInfoW(action, value, None, SPIF_UPDATEINIFILE | SPIF_SENDCHANGE) }.map_err(|e| e.message())
}

fn system32() -> PathBuf {
    PathBuf::from(std::env::var_os("WINDIR").unwrap_or_else(|| r"C:\Windows".into())).join("System32")
}

/// Économiseurs de Windows, triés par nom.
fn windows_savers() -> Vec<(String, String)> {
    let mut list: Vec<(String, String)> = fs::read_dir(system32())
        .map(|d| {
            d.flatten()
                .filter_map(|e| {
                    let file = e.file_name().to_string_lossy().to_lowercase();
                    file.ends_with(".scr").then(|| {
                        let name = WINDOWS_NAMES.iter().find(|n| n.0 == file).map_or_else(|| file.trim_end_matches(".scr").to_string(), |n| t(n.1, n.2, n.3).to_string());
                        (file, name)
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    list.sort_by_key(|a| a.1.to_lowercase());
    list
}

/// Dossier des économiseurs ajoutés.
fn library_dir() -> PathBuf {
    store::data_dir().join("economiseurs")
}

/// Nom de fichier sans chemin ni caractère interdit.
fn safe_file(f: &str) -> bool {
    !f.is_empty() && !f.contains(['/', '\\', ':']) && f != "." && f != ".."
}

/// `MonitorMG.scr`, à côté de l'exécutable (ou dans le dossier des données si celui de
/// l'exécutable est en lecture seule), refait si l'exécutable a changé depuis.
pub(crate) fn ensure_scr() -> Res<PathBuf> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let name = format!("{}.scr", exe.file_stem().map_or("MonitorMG".into(), |s| s.to_string_lossy()));
    let mut last = String::new();
    for dir in [exe.parent().map(Path::to_path_buf), Some(store::data_dir())].into_iter().flatten() {
        let scr = dir.join(&name);
        if same(&scr, &exe) {
            return Ok(scr);
        }
        let _ = fs::create_dir_all(&dir);
        let tmp = scr.with_extension("tmp");
        let _ = fs::remove_file(&tmp);
        // Un lien ne coûte rien et suit les mises à jour ; une copie sinon (FAT32, réseau).
        let made = fs::hard_link(&exe, &tmp).or_else(|_| fs::copy(&exe, &tmp).map(drop)).and_then(|()| fs::rename(&tmp, &scr));
        match made {
            Ok(()) => return Ok(scr),
            Err(e) => last = e.to_string(),
        }
    }
    Err(tr!("Économiseur de MonitorMG impossible à installer : {last}", "Can't install MonitorMG's screen saver: {last}", "无法安装 MonitorMG 的屏幕保护程序：{last}"))
}

/// Même contenu : même taille, et pas plus ancien que l'exécutable (un lien partage tout).
fn same(scr: &Path, exe: &Path) -> bool {
    let (Ok(a), Ok(b)) = (fs::metadata(scr), fs::metadata(exe)) else { return false };
    a.len() == b.len() && a.modified().ok() >= b.modified().ok()
}

/// Chemin comparable : long, en minuscules (Windows écrit parfois un nom court 8.3).
fn norm(p: &Path) -> String {
    fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().to_lowercase()
}

/// Ce que désigne le chemin de l'économiseur de Windows.
fn identify(path: &str, s: &Saver) -> String {
    if path.is_empty() {
        return String::new();
    }
    let p = norm(Path::new(path));
    if ensure_known_scr().is_some_and(|scr| norm(&scr) == p) {
        return format!("builtin:{}", s.builtin);
    }
    if let Some(f) = windows_savers().into_iter().find(|f| norm(&system32().join(&f.0)) == p) {
        return format!("windows:{}", f.0);
    }
    if let Some(i) = s.library.iter().find(|i| norm(&library_dir().join(&i.file)) == p) {
        return format!("user:{}", i.id);
    }
    format!("other:{path}")
}

/// `MonitorMG.scr` s'il existe déjà, sans le créer.
fn ensure_known_scr() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let name = format!("{}.scr", exe.file_stem()?.to_string_lossy());
    [exe.parent()?.join(&name), store::data_dir().join(&name)].into_iter().find(|p| p.is_file())
}

/// État de l'économiseur dans Windows, avec la bibliothèque.
pub(crate) fn view(s: &Saver) -> View {
    let path = reg_text(DESKTOP, "SCRNSAVE.EXE").unwrap_or_default();
    let managed = ["ScreenSaveActive", "SCRNSAVE.EXE", "ScreenSaveTimeOut", "ScreenSaverIsSecure"].iter().any(|v| reg_text(POLICY, v).is_some());
    View {
        active: !path.is_empty() && spi_get(SPI_GETSCREENSAVEACTIVE) != 0,
        timeout: spi_get(SPI_GETSCREENSAVETIMEOUT),
        secure: spi_get(SPI_GETSCREENSAVESECURE) != 0,
        managed,
        current: identify(&path, s),
        builtin: s.builtin.clone(),
        options: s.options.clone(),
        windows: windows_savers(),
        library: s.library.clone(),
    }
}

/// Fichier d'un choix de la bibliothèque ; pour un économiseur de MonitorMG, `MonitorMG.scr`.
pub(crate) fn resolve(choice: &str, s: &Saver) -> Res<PathBuf> {
    let unknown = || t("Économiseur introuvable", "Screen saver not found", "找不到屏幕保护程序").to_string();
    match choice.split_once(':') {
        Some(("builtin", id)) if BUILTINS.iter().any(|b| b.0 == id) => ensure_scr(),
        Some(("windows", f)) => windows_savers().into_iter().find(|w| w.0 == f).map(|w| system32().join(w.0)).ok_or_else(unknown),
        Some(("user", id)) => s.library.iter().find(|i| i.id == id).map(|i| library_dir().join(&i.file)).filter(|p| p.is_file()).ok_or_else(unknown),
        _ => Err(unknown()),
    }
}

/// Nom d'un choix, pour le journal.
pub(crate) fn name_of(choice: &str, s: &Saver) -> String {
    match choice.split_once(':') {
        Some(("builtin", id)) => BUILTINS.iter().find(|b| b.0 == id).map_or(id.to_string(), |b| t(b.1, b.2, b.3).to_string()),
        Some(("windows", f)) => windows_savers().into_iter().find(|w| w.0 == f).map_or(f.to_string(), |w| w.1),
        Some(("user", id)) => s.library.iter().find(|i| i.id == id).map_or(id.to_string(), |i| i.name.clone()),
        _ => choice.to_string(),
    }
}

/// Économiseur de Windows : `path`, ou aucun (`None`, comme « (Aucun) » dans Windows).
pub(crate) fn set_path(path: Option<&Path>) -> Res<()> {
    let key = wide(DESKTOP);
    let r = match path {
        Some(p) => {
            let v: Vec<u16> = p.as_os_str().to_string_lossy().encode_utf16().chain([0]).collect();
            unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, &key, &wide("SCRNSAVE.EXE"), REG_SZ.0, Some(v.as_ptr().cast()), (v.len() * 2) as u32) }
        }
        None => match unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, &key, &wide("SCRNSAVE.EXE")) } {
            windows::Win32::Foundation::ERROR_FILE_NOT_FOUND => windows::Win32::Foundation::ERROR_SUCCESS,
            e => e,
        },
    };
    r.ok().map_err(|e| e.message())?;
    // Prévient Windows et les autres programmes : l'économiseur est (dés)activé.
    spi_set(SPI_SETSCREENSAVEACTIVE, u32::from(path.is_some()))
}

/// Délai d'inactivité enregistré, en secondes ; 0 si Windows n'en a aucun.
pub(crate) fn timeout() -> u32 {
    spi_get(SPI_GETSCREENSAVETIMEOUT)
}

/// Un économiseur activé sans délai enregistré attend 10 minutes, comme le propose Windows.
pub(crate) fn default_timeout() -> Res<()> {
    match timeout() {
        0..60 => set_timeout(600),
        _ => Ok(()),
    }
}

pub(crate) fn set_timeout(secs: u32) -> Res<()> {
    spi_set(SPI_SETSCREENSAVETIMEOUT, secs.clamp(60, 24 * 3600))
}

pub(crate) fn set_secure(on: bool) -> Res<()> {
    spi_set(SPI_SETSCREENSAVESECURE, u32::from(on))
}

/// Lance un économiseur tout de suite, plein écran, comme le fait Windows. Ceux de MonitorMG
/// passent par cet exécutable même, qui reçoit l'économiseur à montrer.
pub(crate) fn preview(choice: &str, s: &Saver) -> Res<()> {
    let mut cmd = match choice.split_once(':') {
        Some(("builtin", id)) if BUILTINS.iter().any(|b| b.0 == id) => {
            let mut c = std::process::Command::new(std::env::current_exe().map_err(|e| e.to_string())?);
            c.args(["/s", "--saver", id]);
            c
        }
        _ => {
            let mut c = std::process::Command::new(resolve(choice, s)?);
            c.arg("/s");
            c
        }
    };
    cmd.spawn().map(drop).map_err(|e| e.to_string())
}

/// Ouvre la fenêtre de réglage d'un économiseur de Windows ou ajouté (`/c`).
pub(crate) fn configure(choice: &str, s: &Saver) -> Res<()> {
    if choice.starts_with("builtin:") {
        return Err(t("Ses réglages sont dans cette page", "Its settings are on this page", "可在此页设置").into());
    }
    std::process::Command::new(resolve(choice, s)?).arg("/c").spawn().map(drop).map_err(|e| e.to_string())
}

/// Nom de fichier propre pour un `.scr` ajouté, sans écraser un fichier de la bibliothèque.
fn library_file(name: &str) -> String {
    let stem: String = Path::new(name).file_stem().map_or_else(String::new, |s| s.to_string_lossy().into_owned());
    let clean: String = stem.chars().filter(|c| !c.is_control() && !r#"<>:"/\|?*"#.contains(*c)).take(60).collect();
    let clean = clean.trim().trim_end_matches('.');
    let base = if clean.is_empty() { "economiseur" } else { clean };
    let dir = library_dir();
    (1..)
        .map(|n| if n == 1 { format!("{base}.scr") } else { format!("{base} ({n}).scr") })
        .find(|f| !dir.join(f).exists())
        .unwrap_or_default()
}

/// Fichier refusé : pas un `.scr` (en-tête « MZ ») ou trop lourd pour en être un.
fn not_scr() -> String {
    t("Ce fichier n'est pas un économiseur d'écran Windows (.scr)", "This file isn't a Windows screen saver (.scr)", "此文件不是 Windows 屏幕保护程序（.scr）").into()
}

/// Ajoute un `.scr` à la bibliothèque : un programme Windows (en-tête « MZ »), copié dans
/// le dossier des données. Renvoie son entrée, nommée d'après le fichier.
pub(crate) fn import(name: &str, bytes: &[u8]) -> Res<Item> {
    if bytes.len() > MAX_SCR || !bytes.starts_with(b"MZ") {
        return Err(not_scr());
    }
    let dir = library_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = library_file(name);
    fs::write(dir.join(&file), bytes).map_err(|e| tr!("Ajout impossible : {e}", "Can't add it: {e}", "无法添加：{e}"))?;
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis();
    let display = file.trim_end_matches(".scr").to_string();
    Ok(Item { id: format!("{ms:x}"), name: display, author: String::new(), url: String::new(), file })
}

/// Retire le fichier d'un économiseur ajouté.
pub(crate) fn delete_file(item: &Item) {
    if safe_file(&item.file) {
        let _ = fs::remove_file(library_dir().join(&item.file));
    }
}

/// Réglages d'un économiseur de MonitorMG : un objet de taille raisonnable.
pub(crate) fn check_options(id: &str, options: &serde_json::Value) -> Res<()> {
    if !BUILTINS.iter().any(|b| b.0 == id) || !options.is_object() || options.to_string().len() > MAX_OPTIONS {
        return Err(t("Réglages refusés (image trop lourde ?)", "Settings refused (image too large?)", "设置被拒绝（图像可能过大）").into());
    }
    Ok(())
}

/// Ajoute à la bibliothèque le `.scr` choisi dans la boîte « Ouvrir » (`views::pick_file`).
pub(crate) fn import_file(path: &Path) -> Res<Item> {
    match crate::views::read_at_most(path, MAX_SCR)? {
        Some(bytes) => import(&crate::views::file_name(path), &bytes),
        None => Err(not_scr()),
    }
}

/// L'image d'un logo est gardée dans les réglages : 300 Ko au plus.
const MAX_IMAGE: usize = 300 * 1024;

/// Image choisie pour le logo rebondissant, en data URL (PNG, JPEG, SVG, WebP ou GIF).
pub(crate) fn image_url(path: &Path) -> Res<String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => return Err(t("Ce fichier n'est pas une image", "This file isn't an image", "此文件不是图片").into()),
    };
    let bytes = crate::views::read_at_most(path, MAX_IMAGE)?.ok_or(t("Image trop lourde : 300 Ko au plus", "Image too large: 300 KB at most", "图片过大：最大 300 KB"))?;
    Ok(format!("data:{mime};base64,{}", base64(&bytes)))
}

/// Base64 standard, avec bourrage (RFC 4648) : quelques lignes plutôt qu'une dépendance.
fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
        for i in 0..4 {
            out.push(if i <= c.len() { char::from(ABC[(n >> (18 - 6 * i)) as usize & 63]) } else { '=' });
        }
    }
    out
}

/// Après une mise à jour de MonitorMG, `MonitorMG.scr` choisi dans Windows est refait.
pub(crate) fn refresh() {
    let Some(path) = reg_text(DESKTOP, "SCRNSAVE.EXE") else { return };
    if ensure_known_scr().is_some_and(|k| norm(&k) == norm(Path::new(&path))) {
        let _ = ensure_scr();
    }
}

// ---------------------------------------------------------------- mode plein écran

/// Ce que Windows demande à un `.scr` : l'afficher, l'aperçu dans le petit écran de sa
/// fenêtre de réglage, ou ses réglages.
#[derive(Debug, PartialEq)]
pub(crate) enum Mode {
    /// Avec, pour un aperçu lancé depuis MonitorMG, l'économiseur à montrer.
    Show(Option<String>),
    Preview,
    Configure,
}

/// `/s`, `/p 1234`, `/c` ou `/c:1234`, en majuscules ou avec un tiret ; rien d'autre.
pub(crate) fn mode(args: &[String]) -> Option<Mode> {
    let a = args.get(1)?.to_ascii_lowercase();
    let flag = a.strip_prefix('/').or_else(|| a.strip_prefix('-'))?;
    match flag {
        "s" => Some(Mode::Show(args.iter().position(|x| x == "--saver").and_then(|i| args.get(i + 1)).cloned())),
        "p" => Some(Mode::Preview),
        f if f == "c" || f.starts_with("c:") => Some(Mode::Configure),
        _ => None,
    }
}

/// Quitte l'économiseur : mouvement de souris, clic ou touche.
#[tauri::command]
pub(crate) async fn saver_exit(app: AppHandle) {
    app.exit(0);
}

/// Processus lancé par Windows (ou par l'aperçu) : une fenêtre plein écran par écran, avec
/// l'économiseur choisi et ses réglages, sans icône, raccourci ni surveillance.
pub(crate) fn run(mode: Mode, context: tauri::Context<Wry>) {
    let id = match mode {
        // Le petit écran de la fenêtre de Windows reste noir.
        Mode::Preview => return,
        Mode::Configure => {
            return store::alert(t(
                "Les économiseurs de MonitorMG se choisissent et se règlent dans MonitorMG, page Économiseur d'écran.",
                "MonitorMG's screen savers are chosen and set up in MonitorMG, on the Screen saver page.", "请在 MonitorMG 的“屏幕保护程序”页面选择和设置内置屏保。",
            ))
        }
        Mode::Show(id) => id,
    };
    let s = store::Store::load().saver.checked();
    let id = id.filter(|i| BUILTINS.iter().any(|b| b.0 == i)).unwrap_or(s.builtin.clone());
    let options = s.options.get(&id).cloned().unwrap_or_else(|| serde_json::json!({}));
    let script = format!("window.SAVER = {};", serde_json::json!({ "id": id, "options": options }));
    // Écrans actifs, un seul pour des écrans dupliqués (même image).
    let screens: Vec<display::Monitor> = display::monitors().unwrap_or_default().into_iter().filter(|m| m.active && m.mirror_of.is_none()).collect();
    let built = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![saver_exit])
        .setup(move |app| {
            for (i, m) in screens.iter().enumerate() {
                let w = views::window(app.handle(), &format!("saver-{i}"), "saver.html")
                    .initialization_script(&script)
                    .title("MonitorMG")
                    .decorations(false)
                    .always_on_top(true)
                    .skip_taskbar(true)
                    .resizable(false)
                    .visible(false)
                    .build()?;
                let _ = w.set_position(PhysicalPosition::new(m.x, m.y));
                let _ = w.set_size(PhysicalSize::new(m.w, m.h));
                let _ = w.set_fullscreen(true);
                let _ = w.show();
                if i == 0 {
                    let _ = w.set_focus();
                }
            }
            Ok(())
        })
        .build(context);
    match built {
        Ok(app) => app.run(|_, _| {}),
        Err(e) => {
            journal::write(Level::Error, Src::System.label(), &tr!("Économiseur d'écran impossible à lancer : {e}", "Can't start the screen saver: {e}", "无法启动屏幕保护程序：{e}"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        std::iter::once("MonitorMG.scr").chain(list.iter().copied()).map(String::from).collect()
    }

    #[test]
    fn windows_screen_saver_arguments_are_recognized() {
        assert_eq!(mode(&args(&["/s"])), Some(Mode::Show(None)));
        assert_eq!(mode(&args(&["/S"])), Some(Mode::Show(None)));
        assert_eq!(mode(&args(&["-s", "--saver", "stars"])), Some(Mode::Show(Some("stars".into()))));
        assert_eq!(mode(&args(&["/p", "1234"])), Some(Mode::Preview));
        assert_eq!(mode(&args(&["/c:5678"])), Some(Mode::Configure));
        assert_eq!(mode(&args(&["/c"])), Some(Mode::Configure));
        // Les commandes de MonitorMG ne s'y trompent pas.
        for a in ["--profile", "--off", "--minimized", "/sx", "/cx"] {
            assert_eq!(mode(&args(&[a])), None, "{a}");
        }
        assert_eq!(mode(&args(&[])), None);
    }

    #[test]
    fn saved_settings_are_kept_in_bounds() {
        let s = Saver {
            builtin: "inconnu".into(),
            options: BTreeMap::from([
                ("logo".to_string(), serde_json::json!({ "speed": 4 })),
                ("stars".to_string(), serde_json::json!(3)),
                ("autre".to_string(), serde_json::json!({})),
            ]),
            library: vec![Item { id: "1".into(), file: r"..\..\x.scr".into(), ..Default::default() }, Item { id: "2".into(), file: "a.scr".into(), ..Default::default() }],
            chosen: String::new(),
        }
        .checked();
        assert_eq!(s.builtin, "logo");
        assert_eq!(s.options.keys().collect::<Vec<_>>(), ["logo"]);
        assert_eq!(s.library.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["2"]);
        assert!(check_options("logo", &serde_json::json!({ "image": "x".repeat(MAX_OPTIONS) })).is_err());
        assert!(check_options("clock", &serde_json::json!({ "seconds": true })).is_ok());
    }

    #[test]
    fn imported_files_are_screen_savers_with_safe_names() {
        assert!(import("x.scr", b"pas un programme").is_err());
        assert!(safe_file("a.scr") && !safe_file(r"..\a.scr") && !safe_file("c:a.scr") && !safe_file(""));
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"M"), "TQ==");
        assert_eq!(base64(b"Ma"), "TWE=");
        assert_eq!(base64(b"Man"), "TWFu");
        assert_eq!(base64(b"MonitorMG"), "TW9uaXRvck1H");
        let f = library_file(r#"Mon "écran".scr"#);
        assert!(f.starts_with("Mon écran") && f.ends_with(".scr"), "{f}");
    }
}
