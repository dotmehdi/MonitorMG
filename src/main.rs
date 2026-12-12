//! MonitorMG : gestionnaire d'affichage pour Windows, à la place des paramètres d'affichage de
//! Windows. Ce fichier tient les commandes appelées par l'interface, le passage obligé de toute
//! modification d'affichage (`act` : confirmation, journal, annulation), la modification des
//! réglages (`save_with`) et le démarrage. Le reste est rangé par module : moteur d'affichage
//! (`display`), réglages (`store`), fenêtres (`views`), zone de notification (`tray`),
//! raccourcis (`hotkeys`), surveillance (`watch`), automatismes (`auto`), ligne de commande
//! (`cli`), mises à jour (`update`), éclairage nocturne de Windows (`nightlight`), écran et
//! veille (`power`), économiseur d'écran (`saver`), profils de couleur (`color`).
//! Architecture et règles : docs/DEVELOPPEMENT.md.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Texte formaté dans la langue de l'interface : `tr!("français {x}", "English {x}", "中文 {x}")`.
/// Pour un texte fixe : `store::t`.
macro_rules! tr {
    ($fr:literal, $en:literal, $zh:literal $(, $a:expr)* $(,)?) => {
        match $crate::store::language() {
            $crate::store::Language::English => format!($en $(, $a)*),
            $crate::store::Language::French => format!($fr $(, $a)*),
            $crate::store::Language::Chinese => format!($zh $(, $a)*),
        }
    };
}

mod auto;
mod cli;
mod color;
mod dim;
mod display;
mod journal;
mod nightlight;
mod osd;
mod hotkeys;
mod placement;
mod power;
mod rekey;
mod saver;
mod store;
mod tray;
mod update;
mod views;
mod watch;

use display::{lock, Res};
use journal::Level;
use hotkeys::*;
use tray::*;
use views::*;
use watch::*;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering};
use std::sync::{mpsc, Mutex, MutexGuard, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use store::t;
use tauri::image::Image;
use tauri::menu::{CheckMenuItemBuilder, Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::window::{Effect, EffectsBuilder};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent, Wry,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
use windows::Win32::UI::WindowsAndMessaging::*;

const VERSION: &str = env!("CARGO_PKG_VERSION");
/// Après un changement de disposition, Windows déplace lui-même les fenêtres : on attend
/// qu'il ait fini avant de les remettre à leur place.
const WINDOWS_SETTLE: Duration = Duration::from_millis(1500);
const NNBSP: char = '\u{202F}';

/// Origine d'une action, affichée dans la vue Activité.
#[derive(Clone, Copy)]
enum Src {
    Window,
    Panel,
    Menu,
    Hotkey,
    Plug,
    Desktop,
    System,
    Schedule,
    Power,
    Program,
    Command,
}

impl Src {
    /// Nom de la source dans la vue Activité et le journal.
    fn label(self) -> &'static str {
        match self {
            Src::Window => t("Fenêtre", "Window", "主窗口"),
            Src::Panel => t("Panneau", "Panel", "托盘面板"),
            Src::Menu => t("Menu", "Menu", "菜单"),
            Src::Hotkey => t("Raccourci", "Shortcut", "快捷键"),
            Src::Plug => t("Branchement", "Connection", "连接"),
            Src::Desktop => t("Bureau", "Desktop", "桌面"),
            Src::System => t("Système", "System", "系统"),
            Src::Schedule => t("Planification", "Schedule", "计划"),
            Src::Power => t("Alimentation", "Power", "电源"),
            Src::Program => t("Programme", "Program", "程序"),
            Src::Command => t("Commande", "Command", "命令"),
        }
    }

    /// Action demandée par l'utilisateur, qui peut la confirmer ; les automatismes non.
    fn manual(self) -> bool {
        !matches!(self, Src::Plug | Src::System | Src::Schedule | Src::Power | Src::Program)
    }
}

enum Decision {
    Keep,
    Revert,
    Replaced,
}

struct Pending {
    id: u64,
    tx: mpsc::Sender<Decision>,
    snap: display::Snapshot,
}

struct App {
    store: Mutex<store::Store>,
    pending: Mutex<Option<Pending>>,
    /// État d'avant la dernière modification et son libellé, pour « Annuler ».
    undo: Mutex<Option<(display::Snapshot, String)>>,
}

#[derive(Serialize)]
struct ProfileView {
    id: String,
    name: String,
    hotkey: Option<String>,
    tiles: Vec<display::Tile>,
    active: bool,
    auto: bool,
    triggers: store::Triggers,
    extras: Vec<ExtraView>,
}

/// Réglage facultatif d'un profil : appliqué ou non, et valeur enregistrée (vide si
/// le profil date d'avant ce réglage).
#[derive(Serialize)]
struct ExtraView {
    id: &'static str,
    on: bool,
    stored: String,
}

#[derive(Serialize)]
struct View {
    monitors: Vec<display::Monitor>,
    /// Profils d'écran installés ; `None` si Windows ne gère pas les profils par écran.
    icc_profiles: Option<Vec<String>>,
    profiles: Vec<ProfileView>,
    topology: Option<&'static str>,
    autostart: bool,
    confirm: store::Confirm,
    identify: store::Identify,
    accent: (String, String),
    undo: Option<String>,
    version: &'static str,
    portable: bool,
    data_dir: String,
    tray_icon: &'static str,
    taskbar_light: bool,
    off_hotkey: Option<String>,
    up_hotkey: Option<String>,
    down_hotkey: Option<String>,
    night_hotkey: Option<String>,
    panel: store::Panel,
    /// Préférences de chaque écran branché, valeurs par défaut comprises : l'interface
    /// n'a pas à les connaître.
    screens: BTreeMap<String, store::Screen>,
    /// Code de luminosité retenu automatiquement pour chaque écran, comme le moteur.
    auto_vcp: BTreeMap<String, u8>,
    schedule: store::Schedule,
    /// Vérification quotidienne des mises à jour, et version plus récente déjà trouvée.
    updates: bool,
    update: Option<String>,
    /// « download », « ready » ou « install » : où en est la version trouvée.
    update_step: Option<&'static str>,
    auto_update: store::AutoUpdate,
    advanced: store::Advanced,
    /// Éclairage nocturne de Windows ; `None` s'il n'a jamais été enregistré sur ce PC.
    night: Option<nightlight::Night>,
}

/// Valeur d'un réglage DDC/CI : en % pour un réglage continu, brute pour un réglage à
/// choix ; `None` si l'écran n'a pas répondu.
#[derive(Serialize)]
struct DdcValue {
    code: u8,
    value: Option<u32>,
}

static NEXT: AtomicU64 = AtomicU64::new(1);
static READING: AtomicBool = AtomicBool::new(false);
static LAST_READ: Mutex<Option<Instant>> = Mutex::new(None);

// ---------------------------------------------------------------- commandes

/// Tout ce qu'affichent la fenêtre et le panneau, lu à chaque rafraîchissement : écrans,
/// profils (avec le profil actuel, reconnu à sa signature), préférences de chaque écran
/// branché, réglages. Relance au passage une lecture de la luminosité, au plus toutes les 5 s.
#[tauri::command]
async fn state(app: AppHandle) -> Res<View> {
    let monitors = display::monitors()?;
    read_brightness(&app, false);
    let sig = display::signature().unwrap_or_default();
    // Noms des écrans pour les réglages des profils : ceux qu'on vient de lire, sans
    // relancer une énumération complète par profil, réglage et écran.
    let names: BTreeMap<&str, &str> = monitors.iter().map(|m| (m.key.as_str(), m.name.as_str())).collect();
    let (profiles, confirm, identify, hotkeys, panel, mut screens, schedule, (updates, auto_update, advanced)) = {
        let s = store(&app);
        let views = s
            .profiles
            .iter()
            .map(|p| ProfileView {
                id: p.id.clone(),
                name: p.name.clone(),
                hotkey: p.hotkey.clone(),
                tiles: display::preview_tiles(&p.tiles, &p.snap),
                active: p.sig == sig,
                auto: p.auto,
                triggers: p.triggers.clone(),
                extras: store::EXTRAS
                    .iter()
                    .map(|&id| ExtraView { id, on: !p.exclude.contains(id), stored: stored(p, id, &names) })
                    .collect(),
            })
            .collect();
        (views, s.confirm, s.identify, [s.off_hotkey.clone(), s.up_hotkey.clone(), s.down_hotkey.clone(), s.night_hotkey.clone()], s.panel.clone(), s.by_key(), s.schedule.clone(), (s.updates, s.auto_update, s.advanced))
    };
    let [off_hotkey, up_hotkey, down_hotkey, night_hotkey] = hotkeys;
    for m in &monitors {
        screens.entry(m.key.clone()).or_default();
    }
    let auto_vcp = screens.iter().map(|(k, s)| (k.clone(), store::Screen { vcp: None, ..s.clone() }.brightness_code())).collect();
    let undo = lock(&state_of(&app).undo).as_ref().map(|u| u.1.clone());
    Ok(View {
        monitors,
        icc_profiles: color::available().then(color::installed),
        profiles,
        topology: display::topology(),
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
        confirm,
        identify,
        accent: store::accent(),
        undo,
        version: VERSION,
        portable: store::portable(),
        data_dir: store::data_dir().display().to_string(),
        tray_icon: tray_name(&app),
        taskbar_light: store::light_taskbar(),
        off_hotkey,
        up_hotkey,
        down_hotkey,
        night_hotkey,
        panel,
        screens,
        auto_vcp,
        schedule,
        updates,
        update: update::newer(),
        update_step: update::step(),
        auto_update,
        advanced,
        night: nightlight::read(),
    })
}

#[tauri::command]
async fn set_enabled(app: AppHandle, key: String, on: bool) -> Res<()> {
    let what = format!("{} {}", display::name(&key), if on { t("activé", "enabled", "已启用") } else { t("désactivé", "disabled", "已停用") });
    from_window(&app, &what, true, || display::set_enabled(&key, on))
}

#[tauri::command]
async fn set_primary(app: AppHandle, key: String) -> Res<()> {
    let what = tr!("{} devient l'écran principal", "{} is now the main display", "{} 已设为主显示器", display::name(&key));
    from_window(&app, &what, false, || display::set_primary(&key))
}

#[tauri::command]
async fn set_positions(app: AppHandle, list: Vec<(String, i32, i32)>) -> Res<()> {
    from_window(&app, t("Disposition modifiée", "Layout changed", "布局已更改"), false, || display::set_positions(&list))
}

#[tauri::command]
async fn set_mode(app: AppHandle, key: String, w: u32, h: u32, hz: u32) -> Res<()> {
    from_window(&app, &mode_label(&display::name(&key), w, h, hz), true, || display::set_mode(&key, w, h, hz))
}

#[tauri::command]
async fn set_rotation(app: AppHandle, key: String, deg: u32) -> Res<()> {
    let label = match deg {
        90 => t("portrait", "portrait", "纵向"),
        180 => t("paysage retourné", "landscape (flipped)", "横向（翻转）"),
        270 => t("portrait retourné", "portrait (flipped)", "纵向（翻转）"),
        _ => t("paysage", "landscape", "横向"),
    };
    let what = tr!("{} : orientation {label}", "{}: orientation {label}", "{}：方向为{label}", display::name(&key));
    from_window(&app, &what, true, || display::set_rotation(&key, deg))
}

#[tauri::command]
async fn set_scale(app: AppHandle, key: String, pct: u32) -> Res<()> {
    let what = tr!("{} : mise à l'échelle {pct}{NNBSP}%", "{}: scale {pct}%", "{}：缩放 {pct}%", display::name(&key));
    from_window(&app, &what, false, || display::set_scale(&key, pct))
}

#[tauri::command]
async fn set_hdr(app: AppHandle, key: String, on: bool) -> Res<()> {
    let what = tr!("{} : HDR {}", "{}: HDR {}", "{}：HDR {}", display::name(&key), if on { t("activé", "on", "已开启") } else { t("désactivé", "off", "已关闭") });
    from_window(&app, &what, false, || display::set_hdr(&key, on))
}

/// Profil de couleur d'un écran pour le mode affiché (HDR ou SDR) : associé aussitôt, puis
/// retenu sous son identité et réassocié quand Windows l'oublie (`recolor`). `None` :
/// MonitorMG ne s'en occupe plus, l'association de Windows reste telle quelle. Hors `act()` :
/// l'annulation rétablit la configuration d'affichage, pas les profils de couleur.
#[tauri::command]
async fn set_color_profile(app: AppHandle, key: String, name: Option<String>) -> Res<()> {
    let screen = display::name(&key);
    let what = match &name {
        Some(n) => tr!("{screen} : profil de couleur « {n} »", "{screen}: color profile “{n}”", "{screen}：颜色配置文件「{n}」"),
        None => tr!("{screen} : profil de couleur laissé à Windows", "{screen}: color profile left to Windows", "{screen}：颜色配置文件交由 Windows 决定"),
    };
    let r = (|| {
        let o = display::outputs()?.into_iter().find(|o| o.key == key).ok_or(t("Écran introuvable", "Display not found", "找不到显示器"))?;
        if let Some(n) = &name {
            // Le nom vient de l'interface : seulement un profil d'écran installé.
            if !color::installed().contains(n) {
                return Err(t("Ce profil de couleur n'est pas installé", "This color profile isn't installed", "此颜色配置文件未安装").into());
            }
            color::assign(&o, n)?;
        }
        save_with(&app, |s| {
            s.plugged(&key)?;
            let sc = s.screen_mut(&key);
            *if o.hdr { &mut sc.icc_hdr } else { &mut sc.icc } = name.clone();
            Ok(())
        })
    })();
    match &r {
        Ok(()) => note(&app, Level::Ok, Src::Window, &what),
        Err(e) => note(&app, Level::Error, Src::Window, &tr!("{what} : échec. {e}", "{what}: failed. {e}", "{what}失败。{e}")),
    }
    changed(&app);
    r
}

/// Installe un profil de couleur choisi dans la boîte « Ouvrir » de MonitorMG
/// (`views::pick_file`), puis l'associe à l'écran `key` comme `set_color_profile`.
/// Rien si l'utilisateur annule.
#[tauri::command]
async fn color_import(app: AppHandle, key: String) -> Res<()> {
    if !color::available() {
        return Err(t("Windows ne gère pas les profils de couleur par écran", "Windows doesn't manage color profiles per display", "此 Windows 版本不支持按显示器设置颜色配置文件").into());
    }
    let title = t("Importer un profil de couleur", "Import a color profile", "导入颜色配置文件");
    let Some(path) = views::pick_file(&app, title, t("Profils de couleur", "Color profiles", "颜色配置文件"), "*.icc;*.icm")? else { return Ok(()) };
    let raw = views::file_name(&path);
    let name = match color::install_file(&path) {
        Ok(n) => n,
        Err(e) => {
            note(&app, Level::Error, Src::Window, &tr!("Profil de couleur « {raw} » : installation impossible. {e}", "Color profile “{raw}”: can't install it. {e}", "颜色配置文件「{raw}」：无法安装。{e}"));
            return Err(e);
        }
    };
    note(&app, Level::Ok, Src::Window, &tr!("Profil de couleur « {name} » installé dans Windows", "Color profile “{name}” installed in Windows", "已在 Windows 中安装颜色配置文件「{name}」"));
    set_color_profile(app, key, Some(name)).await
}

/// Ni journal ni rafraîchissement : le curseur envoie ses valeurs pendant le glissement.
#[tauri::command]
async fn set_brightness(app: AppHandle, key: String, pct: u32) -> Res<()> {
    display::set_brightness(&key, pct)?;
    follow(&app, &key, pct);
    Ok(())
}

/// Codes VCP de l'écran, lus une fois puis gardés dans ses préférences.
#[tauri::command]
async fn ddc_caps(app: AppHandle, key: String, force: bool) -> Res<BTreeMap<u8, Vec<u8>>> {
    let known = store(&app).screen(&key).map(|s| s.caps.clone()).filter(|c| !c.is_empty());
    if let (false, Some(c)) = (force, known) {
        return Ok(c);
    }
    let caps = display::vcp_caps(&key)?;
    save_with(&app, |s| {
        s.screen_mut(&key).caps = caps.clone();
        Ok(())
    })?;
    retune(&app);
    Ok(caps)
}

/// Valeurs actuelles des réglages affichés dans le panneau.
#[tauri::command]
async fn ddc_values(app: AppHandle, key: String) -> Res<Vec<DdcValue>> {
    let sc = store(&app).screen(&key).cloned().unwrap_or_default();
    let codes: Vec<u8> = sc.features.iter().map(|f| f.code).collect();
    if codes.is_empty() {
        return Ok(Vec::new());
    }
    Ok(display::vcp_get(&key, &codes)?
        .into_iter()
        .map(|(code, r)| {
            let value = r.and_then(|(cur, max)| match sc.discrete(code) {
                // Certains écrans renvoient l'entrée avec un octet de poids fort.
                true => Some(cur & 0xFF),
                false if code == display::VCP_POWER => Some(cur),
                false => display::percent((cur, max)).map(|p| feature_range(&sc, code).to_slider(p)),
            });
            DdcValue { code, value }
        })
        .collect())
}

/// Règle un réglage affiché dans le panneau : en % s'il est continu, valeur brute sinon.
/// Les autres codes sont refusés : certains remettent l'écran à zéro.
#[tauri::command]
async fn ddc_set(app: AppHandle, key: String, code: u8, value: u32) -> Res<()> {
    let sc = store(&app).screen(&key).cloned().unwrap_or_default();
    if !sc.features.iter().any(|f| f.code == code) {
        return Err(t("Ce réglage n'est pas activé pour cet écran", "This control isn't enabled for this display", "此显示器未启用该控件").into());
    }
    if sc.discrete(code) || code == display::VCP_POWER {
        if !sc.allows(code, value) {
            return Err(t("L'écran n'annonce pas cette valeur", "The display doesn't offer this value", "此显示器不支持该值").into());
        }
        Ok(display::vcp_set(&key, code, value)?)
    } else {
        Ok(display::vcp_level(&key, code, value, feature_range(&sc, code))?)
    }
}

/// Allume ou éteint un écran par DDC/CI (code D6). `on` : l'état voulu ; sans lui, on
/// bascule d'après l'état lu. Un état illisible n'éteint jamais : on allume. Renvoie la
/// valeur D6 envoyée en premier (1 : allumé).
#[tauri::command]
async fn ddc_power(app: AppHandle, key: String, on: Option<bool>) -> Res<u32> {
    let (sc, signal) = {
        let s = store(&app);
        (s.screen(&key).cloned().unwrap_or_default(), s.panel.power)
    };
    let on = match on {
        Some(on) => on,
        None => display::vcp_get(&key, &[display::VCP_POWER])?.first().and_then(|x| x.1).is_none_or(|(cur, _)| cur != 1),
    };
    let name = display::name(&key);
    if on {
        display::vcp_set(&key, display::VCP_POWER, 1)?;
        note(&app, Level::Ok, Src::Panel, &tr!("{name} allumé", "{name} turned on", "{name} 已开启"));
        return Ok(1);
    }
    // Seules les valeurs que l'écran annonce (le BenQ EW3270U n'a pas de veille).
    let values: Vec<u32> = signal.values().iter().copied().filter(|&v| sc.allows(display::VCP_POWER, v)).collect();
    let first = *values.first().ok_or(t("L'écran n'annonce pas ce signal d'extinction", "The display doesn't offer this power-off signal", "此显示器不支持该关屏信号"))?;
    display::vcp_set(&key, display::VCP_POWER, first)?;
    for &v in &values[1..] {
        let _ = display::vcp_set(&key, display::VCP_POWER, v);
    }
    note(&app, Level::Ok, Src::Panel, &tr!("{name} éteint", "{name} turned off", "{name} 已关闭"));
    Ok(first)
}

/// Enregistre les préférences d'un écran et renvoie celles retenues (nettoyées), pour
/// que l'interface parte toujours de l'état enregistré.
#[tauri::command]
async fn set_screen(app: AppHandle, key: String, screen: store::Screen) -> Res<store::Screen> {
    let kept = save_with(&app, |s| {
        s.plugged(&key)?;
        let (caps, input_hotkey, icc, icc_hdr, model) = s.screen(&key).map(|x| (x.caps.clone(), x.input_hotkey.clone(), x.icc.clone(), x.icc_hdr.clone(), x.model.clone())).unwrap_or_default();
        // Le raccourci de bascule d'entrée passe par `input_hotkey`, qui l'enregistre auprès de
        // Windows ; les profils de couleur par `set_color_profile`, qui les associent.
        let screen = store::Screen { input_hotkey, icc, icc_hdr, model, ..screen }.checked(caps)?;
        // Le modèle noté ne compte pas : sans autre réglage, les préférences disparaissent.
        if (store::Screen { model: String::new(), ..screen.clone() }) == store::Screen::default() {
            s.screens.remove(&s.id(&key));
        } else {
            s.screens.insert(s.id(&key), screen.clone());
        }
        Ok(screen)
    })?;
    retune(&app);
    read_brightness(&app, true);
    changed(&app);
    Ok(kept)
}

#[tauri::command]
async fn set_panel(app: AppHandle, panel: store::Panel) -> Res<()> {
    save_with(&app, |s| {
        s.panel = panel.checked();
        Ok(())
    })
}

#[tauri::command]
async fn screens_off_now(app: AppHandle) {
    screens_off(&app, Src::Panel);
}

#[tauri::command]
async fn open_main(app: AppHandle, view: Option<String>) {
    show_main_at(&app, view);
}

/// Le panneau prend la hauteur de son contenu, ancré contre la barre des tâches.
#[tauri::command]
async fn flyout_fit(window: WebviewWindow, h: f64) -> Res<()> {
    let mon = window.current_monitor().ok().flatten().ok_or(t("Écran introuvable", "Display not found", "找不到显示器"))?;
    let (wa, sf) = (mon.work_area(), mon.scale_factor());
    let h = h.clamp(120.0, wa.size.height as f64 / sf);
    let size = PhysicalSize::new((FLYOUT_W * sf) as u32, (h * sf) as u32);
    let _ = window.set_size(size);
    window.set_position(flyout_at(wa, size, taskbar_edge())).map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_topology(app: AppHandle, kind: String) -> Res<()> {
    from_window(&app, &tr!("Projection : {}", "Projection: {}", "投影：{}", topology_label(&kind)), true, || display::set_topology(&kind))
}

#[tauri::command]
async fn undo(app: AppHandle) -> Res<()> {
    undo_last(&app, Src::Window)
}

#[tauri::command]
async fn activity() -> Vec<journal::Entry> {
    journal::recent(300)
}

/// Ce que l'interface ne sait pas, pour composer le rapport de diagnostic.
#[derive(Serialize)]
struct Diagnostic {
    /// « Windows 25H2 (26200) ».
    windows: String,
    adapters: Vec<String>,
    /// Modèle de chaque écran branché (identifiant PnP de son EDID, « GBT3214 »), par clé
    /// de connecteur. Jamais son numéro de série.
    models: BTreeMap<String, String>,
}

#[tauri::command]
async fn diagnostic() -> Diagnostic {
    let models = display::seen().unwrap_or_default().into_iter().filter(|s| !s.model.is_empty()).map(|s| (s.key, s.model)).collect();
    Diagnostic { windows: store::windows_version(), adapters: display::adapters(), models }
}

#[tauri::command]
async fn open_data_dir() -> Res<()> {
    let dir = store::data_dir();
    let _ = std::fs::create_dir_all(&dir);
    let explorer = std::path::PathBuf::from(std::env::var_os("WINDIR").unwrap_or_else(|| r"C:\Windows".into())).join("explorer.exe");
    std::process::Command::new(explorer).arg(dir).spawn().map(drop).map_err(|e| e.to_string())
}

#[tauri::command]
async fn identify_cmd(app: AppHandle) -> Res<()> {
    identify(&app)
}

#[tauri::command]
async fn confirm(app: AppHandle, keep: bool) {
    let pending = lock(&state_of(&app).pending).take();
    if let Some(p) = pending {
        let _ = p.tx.send(if keep { Decision::Keep } else { Decision::Revert });
    }
    if let Some(w) = app.get_webview_window("confirm") {
        let _ = w.destroy();
    }
}

#[tauri::command]
async fn profile_save(app: AppHandle, name: String) -> Res<String> {
    let p = store::capture(clean_name(&name)?)?;
    let (id, name) = (p.id.clone(), p.name.clone());
    save_with(&app, |s| {
        s.profiles.push(p);
        Ok(())
    })?;
    note(&app, Level::Ok, Src::Window, &tr!("Profil « {name} » enregistré", "Profile “{name}” saved", "已保存配置方案「{name}」"));
    changed(&app);
    Ok(id)
}

#[tauri::command]
async fn profile_update(app: AppHandle, id: String) -> Res<()> {
    let name = store(&app).get_mut(&id)?.name.clone();
    // Capture hors verrou : elle relit la luminosité en DDC/CI, parfois plusieurs secondes.
    let fresh = store::capture(name.clone())?;
    let rival = save_with(&app, |s| {
        let p = s.get_mut(&id)?;
        if p.windows.is_empty() {
            // Profil d'avant la place des fenêtres : elles restent à demander.
            p.exclude.insert(store::WINDOWS.into());
        }
        (p.sig, p.tiles, p.snap, p.screens, p.windows) = (fresh.sig, fresh.tiles, fresh.snap, fresh.screens, fresh.windows);
        // Ses nouveaux écrans sont ceux d'un autre profil automatique : il cède la place.
        let rival = s.auto_rival(&id).filter(|_| s.profiles.iter().any(|p| p.id == id && p.auto));
        if rival.is_some() {
            s.get_mut(&id)?.auto = false;
        }
        Ok(rival)
    })?;
    note(&app, Level::Ok, Src::Window, &tr!("Profil « {name} » remplacé par l'affichage actuel", "Profile “{name}” replaced with the current setup", "已用当前布局替换「{name}」"));
    if let Some(other) = &rival {
        note(&app, Level::Warn, Src::Window, &tr!(
            "« {name} » ne s'applique plus au branchement : « {other} » le fait déjà pour ces écrans",
            "“{name}” is no longer applied on connect: “{other}” already is for these displays",
            "「{name}」不再在连接时应用：「{other}」已对这些显示器启用此选项"
        ));
    }
    changed(&app);
    Ok(())
}

#[tauri::command]
async fn profile_rename(app: AppHandle, id: String, name: String) -> Res<()> {
    let name = clean_name(&name)?;
    let old = save_with(&app, |s| Ok(std::mem::replace(&mut s.get_mut(&id)?.name, name.clone())))?;
    note(&app, Level::Ok, Src::Window, &tr!("Profil « {old} » renommé « {name} »", "Profile “{old}” renamed “{name}”", "已将「{old}」重命名为「{name}」"));
    changed(&app);
    Ok(())
}

#[tauri::command]
async fn profile_delete(app: AppHandle, id: String) -> Res<()> {
    let name = save_with(&app, |s| {
        let name = s.get_mut(&id)?.name.clone();
        s.profiles.retain(|p| p.id != id);
        Ok(name)
    })?;
    register_hotkeys(&app);
    note(&app, Level::Ok, Src::Window, &tr!("Profil « {name} » supprimé", "Profile “{name}” deleted", "已删除配置方案「{name}」"));
    changed(&app);
    Ok(())
}

#[tauri::command]
async fn profile_move(app: AppHandle, id: String, to: usize) -> Res<()> {
    save_with(&app, |s| {
        let from = s.profiles.iter().position(|p| p.id == id).ok_or(t("Profil introuvable", "Profile not found", "找不到配置方案"))?;
        let p = s.profiles.remove(from);
        let to = to.min(s.profiles.len());
        s.profiles.insert(to, p);
        Ok(())
    })?;
    changed(&app);
    Ok(())
}

#[tauri::command]
async fn profile_apply(app: AppHandle, id: String, panel: Option<bool>) -> Res<String> {
    apply_profile(&app, if panel == Some(true) { Src::Panel } else { Src::Window }, &id)
}

#[tauri::command]
async fn profile_hotkey(app: AppHandle, id: String, hotkey: Option<String>) -> Res<()> {
    assign_hotkey(&app, &id, hotkey.clone())?;
    let name = store(&app).get_mut(&id)?.name.clone();
    let what = match &hotkey {
        Some(h) => tr!("Raccourci {h} attribué au profil « {name} »", "Shortcut {h} assigned to profile “{name}”", "已将快捷键 {h} 分配给「{name}」"),
        None => tr!("Raccourci du profil « {name} » retiré", "Shortcut removed from profile “{name}”", "已移除「{name}」的快捷键"),
    };
    note(&app, Level::Ok, Src::Window, &what);
    changed(&app);
    Ok(())
}

/// Raccourci d'une action : éteindre les écrans, monter ou baisser la luminosité, basculer
/// l'éclairage nocturne.
#[tauri::command]
async fn action_hotkey(app: AppHandle, action: String, hotkey: Option<String>) -> Res<()> {
    let label = match action.as_str() {
        OFF => t("l'extinction des écrans", "turning displays off", "关闭显示器"),
        UP => t("la hausse de luminosité", "brightness up", "调高亮度"),
        DOWN => t("la baisse de luminosité", "brightness down", "调低亮度"),
        NIGHT => t("l'éclairage nocturne", "night light", "夜间模式"),
        _ => return Err(t("Action inconnue", "Unknown action", "未知操作").into()),
    };
    assign_hotkey(&app, &action, hotkey.clone())?;
    let what = match &hotkey {
        Some(h) => tr!("Raccourci {h} attribué à {label}", "Shortcut {h} assigned to {label}", "已将快捷键 {h} 分配给{label}"),
        None => tr!("Raccourci de {label} retiré", "Shortcut for {label} removed", "已移除{label}的快捷键"),
    };
    note(&app, Level::Ok, Src::Window, &what);
    changed(&app);
    Ok(())
}

#[tauri::command]
async fn profile_auto(app: AppHandle, id: String, on: bool) -> Res<()> {
    save_with(&app, |s| {
        // Un seul profil s'applique au branchement des mêmes écrans : le second serait ignoré.
        if let Some(other) = s.auto_rival(&id).filter(|_| on) {
            return Err(tr!(
                "« {other} » s'applique déjà au branchement de ces écrans. Retirez-lui d'abord cette option.",
                "“{other}” is already applied when these displays are connected. Turn that option off on it first.",
                "「{other}」已设置为在连接这些显示器时应用，请先取消它的这个选项。"
            ));
        }
        let p = s.get_mut(&id)?;
        if on && p.screens.is_empty() {
            return Err(t("Profil trop ancien : remplacez-le d'abord par l'affichage actuel", "Profile too old. Replace it with the current setup first", "此方案版本过旧，请先用当前布局替换").into());
        }
        p.auto = on;
        Ok(())
    })?;
    changed(&app);
    Ok(())
}

/// Déclencheurs d'un profil : heure fixe, changement d'alimentation, lancement d'un programme.
#[tauri::command]
async fn profile_triggers(app: AppHandle, id: String, triggers: store::Triggers) -> Res<()> {
    let name = save_with(&app, |s| {
        let p = s.get_mut(&id)?;
        p.triggers = triggers.checked();
        Ok(p.name.clone())
    })?;
    note(&app, Level::Ok, Src::Window, &tr!("Déclencheurs du profil « {name} » modifiés", "Triggers of profile “{name}” changed", "已更改「{name}」的触发条件"));
    changed(&app);
    Ok(())
}

/// Luminosité selon l'heure : enregistrée, puis appliquée aussitôt si elle est active.
/// Renvoie les étapes retenues (triées, dans les bornes).
#[tauri::command]
async fn set_schedule(app: AppHandle, schedule: store::Schedule) -> Res<store::Schedule> {
    let kept = save_with(&app, |s| {
        s.schedule = schedule.checked();
        Ok(s.schedule.clone())
    })?;
    auto::wake(auto::Wake::Apply);
    changed(&app);
    Ok(kept)
}

/// Vérification quotidienne des mises à jour. Activée, une première a lieu tout de suite.
#[tauri::command]
async fn set_updates(app: AppHandle, on: bool) -> Res<()> {
    save_with(&app, |s| {
        s.updates = on;
        Ok(())
    })?;
    if on {
        thread::spawn(move || update::check_quietly(&app));
    }
    Ok(())
}

/// « Vérifier maintenant » : renvoie la version disponible, s'il y en a une plus récente,
/// et la télécharge ou l'installe ensuite si c'est réglé ainsi.
#[tauri::command]
async fn check_update(app: AppHandle) -> Res<Option<String>> {
    let found = update::check()?;
    changed(&app);
    if found.is_some() {
        thread::spawn(move || update::follow(&app));
    }
    Ok(found)
}

#[tauri::command]
async fn download_update(app: AppHandle) -> Res<()> {
    update::download(&app)
}

#[tauri::command]
async fn install_update(app: AppHandle) -> Res<()> {
    update::install(&app)
}

#[tauri::command]
async fn set_auto_update(app: AppHandle, auto: store::AutoUpdate) -> Res<()> {
    save_with(&app, |s| {
        s.auto_update = auto;
        Ok(())
    })?;
    // Une version déjà trouvée suit les nouveaux réglages sans attendre la prochaine vérification.
    thread::spawn(move || update::follow(&app));
    Ok(())
}

/// Allume ou éteint l'éclairage nocturne de Windows.
#[tauri::command]
async fn night_on(app: AppHandle, on: bool, panel: Option<bool>) -> Res<()> {
    toggle_night(&app, if panel == Some(true) { Src::Panel } else { Src::Window }, Some(on))
}

/// Intensité de l'éclairage nocturne, en %. Ni journal ni rafraîchissement : le curseur
/// envoie ses valeurs pendant le glissement, et Windows signale le changement (`nightlight::watch`).
#[tauri::command]
async fn night_strength(pct: u32) -> Res<()> {
    nightlight::set_strength(pct)
}

/// Planification de l'éclairage nocturne : du coucher au lever du soleil, ou de `start` à
/// `end` (minutes depuis minuit).
#[tauri::command]
async fn night_schedule(app: AppHandle, on: bool, sun: bool, start: u32, end: u32) -> Res<()> {
    if start >= 1440 || end >= 1440 {
        return Err(t("Heure invalide", "Invalid time", "时间无效").into());
    }
    nightlight::set_schedule(on, sun, start, end)?;
    let what = match (on, sun) {
        (false, _) => t("Planification de l'éclairage nocturne désactivée", "Night light schedule turned off", "已关闭夜间模式计划").to_string(),
        (true, true) => t("Éclairage nocturne planifié du coucher au lever du soleil", "Night light scheduled from sunset to sunrise", "已设为从日落到日出开启夜间模式").into(),
        (true, false) => tr!("Éclairage nocturne planifié de {} à {}", "Night light scheduled from {} to {}", "夜间模式已设为从 {} 到 {}", hhmm(start), hhmm(end)),
    };
    note(&app, Level::Ok, Src::Window, &what);
    Ok(())
}

/// Ouvre une des pages des paramètres de Windows que MonitorMG reprend.
#[tauri::command]
async fn windows_settings(page: String) -> Res<()> {
    // La fenêtre de l'économiseur d'écran n'existe que dans le Panneau de configuration.
    let (file, params) = match page.as_str() {
        "nightlight" => (w!("ms-settings:nightlight"), PCWSTR::null()),
        "power" => (w!("ms-settings:powersleep"), PCWSTR::null()),
        "screensaver" => (w!("control.exe"), w!("desk.cpl,,@screensaver")),
        _ => return Err(t("Page inconnue", "Unknown page", "未知页面").into()),
    };
    let r = unsafe { windows::Win32::UI::Shell::ShellExecuteW(None, w!("open"), file, params, PCWSTR::null(), SW_SHOWNORMAL) };
    // ShellExecute renvoie une valeur supérieure à 32 quand il réussit.
    match r.0 as usize > 32 {
        true => Ok(()),
        false => Err(t("Impossible d'ouvrir les paramètres de Windows", "Can't open Windows Settings", "无法打开 Windows 设置").into()),
    }
}

/// Écran et veille, boutons et capot : réglages du mode d'alimentation actif de Windows.
#[tauri::command]
async fn power_state() -> Res<power::Power> {
    power::read()
}

/// Écrit un réglage d'alimentation, sur secteur ou sur batterie (`dc`), et le consigne.
#[tauri::command]
async fn power_set(app: AppHandle, id: String, dc: bool, value: u32) -> Res<()> {
    power::set(&id, dc, value)?;
    note(&app, Level::Ok, Src::Window, &power::describe(&id, dc, value));
    Ok(())
}

/// Économiseur d'écran : réglages de Windows et bibliothèque.
#[tauri::command]
async fn saver_state(app: AppHandle) -> saver::View {
    let s = store(&app).saver.clone();
    saver::view(&s)
}

/// Active ou désactive l'économiseur ; réactivé, il reprend le dernier choisi.
#[tauri::command]
async fn saver_active(app: AppHandle, on: bool) -> Res<()> {
    let s = store(&app).saver.clone();
    if on {
        let choice = if s.chosen.is_empty() { format!("builtin:{}", s.builtin) } else { s.chosen.clone() };
        saver::set_path(Some(&saver::resolve(&choice, &s)?))?;
        saver::default_timeout()?;
    } else {
        saver::set_path(None)?;
    }
    note(&app, Level::Ok, Src::Window, if on { t("Économiseur d'écran activé", "Screen saver turned on", "已开启屏幕保护程序") } else { t("Économiseur d'écran désactivé", "Screen saver turned off", "已关闭屏幕保护程序") });
    Ok(())
}

/// Choisit l'économiseur de Windows dans la bibliothèque, et l'active.
#[tauri::command]
async fn saver_choose(app: AppHandle, choice: String) -> Res<()> {
    let s = store(&app).saver.clone();
    saver::set_path(Some(&saver::resolve(&choice, &s)?))?;
    saver::default_timeout()?;
    save_with(&app, |st| {
        if let Some(id) = choice.strip_prefix("builtin:") {
            st.saver.builtin = id.into();
        }
        st.saver.chosen = choice.clone();
        Ok(())
    })?;
    note(&app, Level::Ok, Src::Window, &tr!("Économiseur d'écran : {}", "Screen saver: {}", "屏幕保护程序：{}", saver::name_of(&choice, &s)));
    Ok(())
}

/// Délai d'inactivité avant l'économiseur, en secondes.
#[tauri::command]
async fn saver_timeout(app: AppHandle, secs: u32) -> Res<()> {
    saver::set_timeout(secs)?;
    note(&app, Level::Ok, Src::Window, &tr!("Économiseur d'écran après {}", "Screen saver after {}", "空闲 {} 后启动屏幕保护程序", power::duration(secs.clamp(60, 24 * 3600))));
    Ok(())
}

/// Écran de connexion à la reprise.
#[tauri::command]
async fn saver_secure(app: AppHandle, on: bool) -> Res<()> {
    saver::set_secure(on)?;
    let what = match on {
        true => t("Écran de connexion à la sortie de l'économiseur d'écran", "Sign-in screen when the screen saver ends", "屏保结束时显示登录屏幕"),
        false => t("Plus d'écran de connexion à la sortie de l'économiseur d'écran", "No sign-in screen when the screen saver ends", "屏保结束时不显示登录屏幕"),
    };
    note(&app, Level::Ok, Src::Window, what);
    Ok(())
}

/// Réglages d'un économiseur de MonitorMG. Ni journal ni rafraîchissement : les curseurs
/// envoient leurs valeurs pendant le glissement.
#[tauri::command]
async fn saver_options(app: AppHandle, id: String, options: serde_json::Value) -> Res<()> {
    saver::check_options(&id, &options)?;
    save_with(&app, |s| {
        s.saver.options.insert(id, options);
        Ok(())
    })
}

/// Lance un économiseur plein écran, tout de suite.
#[tauri::command]
async fn saver_preview(app: AppHandle, choice: String) -> Res<()> {
    let s = store(&app).saver.clone();
    saver::preview(&choice, &s)
}

/// Fenêtre de réglage d'un économiseur de Windows ou ajouté.
#[tauri::command]
async fn saver_configure(app: AppHandle, choice: String) -> Res<()> {
    let s = store(&app).saver.clone();
    saver::configure(&choice, &s)
}

/// Ajoute à la bibliothèque un `.scr` choisi dans la boîte « Ouvrir » de MonitorMG ;
/// `None` si l'utilisateur annule.
#[tauri::command]
async fn saver_import(app: AppHandle) -> Res<Option<String>> {
    let title = t("Ajouter un économiseur d'écran", "Add a screen saver", "添加屏幕保护程序");
    let Some(path) = views::pick_file(&app, title, t("Économiseurs d'écran", "Screen savers", "屏幕保护程序"), "*.scr")? else { return Ok(None) };
    let item = saver::import_file(&path)?;
    let (id, shown) = (item.id.clone(), item.name.clone());
    save_with(&app, |s| {
        s.saver.library.push(item);
        Ok(())
    })?;
    note(&app, Level::Ok, Src::Window, &tr!("Économiseur « {shown} » ajouté à la bibliothèque", "Screen saver “{shown}” added to the library", "已将屏幕保护程序「{shown}」添加到库中"));
    Ok(Some(id))
}

/// Image du logo rebondissant, choisie dans la boîte « Ouvrir » de MonitorMG, en data URL
/// (300 Ko au plus) ; `None` si l'utilisateur annule.
#[tauri::command]
async fn saver_image(app: AppHandle) -> Res<Option<String>> {
    let title = t("Choisir une image", "Choose an image", "选择图片");
    let Some(path) = views::pick_file(&app, title, t("Images", "Images", "图片"), "*.png;*.jpg;*.jpeg;*.svg;*.webp;*.gif")? else { return Ok(None) };
    saver::image_url(&path).map(Some)
}

/// Nom et crédits d'un économiseur ajouté.
#[tauri::command]
async fn saver_edit(app: AppHandle, id: String, name: String, author: String, url: String) -> Res<()> {
    let clean = |s: &str, n: usize| s.trim().chars().filter(|c| !c.is_control()).take(n).collect::<String>();
    let (name, author, url) = (clean(&name, 60), clean(&author, 80), clean(&url, 200));
    if name.is_empty() {
        return Err(t("Donnez-lui un nom", "Give it a name", "请输入名称").into());
    }
    if !url.is_empty() && !url.starts_with("https://") && !url.starts_with("http://") {
        return Err(t("L'adresse doit commencer par https://", "The address must start with https://", "地址必须以 https:// 开头").into());
    }
    save_with(&app, |s| {
        let item = s.saver.library.iter_mut().find(|i| i.id == id).ok_or(t("Économiseur introuvable", "Screen saver not found", "找不到屏幕保护程序"))?;
        (item.name, item.author, item.url) = (name, author, url);
        Ok(())
    })
}

/// Retire un économiseur ajouté, sauf s'il est celui de Windows.
#[tauri::command]
async fn saver_remove(app: AppHandle, id: String) -> Res<()> {
    let s = store(&app).saver.clone();
    if saver::view(&s).current == format!("user:{id}") {
        return Err(t("C'est l'économiseur de Windows : choisissez-en d'abord un autre", "It's the Windows screen saver: choose another one first", "Windows 正在使用此屏保，请先选择其他屏保").into());
    }
    let item = save_with(&app, |st| {
        let at = st.saver.library.iter().position(|i| i.id == id).ok_or(t("Économiseur introuvable", "Screen saver not found", "找不到屏幕保护程序"))?;
        if st.saver.chosen == format!("user:{id}") {
            st.saver.chosen.clear();
        }
        Ok(st.saver.library.remove(at))
    })?;
    saver::delete_file(&item);
    note(&app, Level::Ok, Src::Window, &tr!("Économiseur « {} » retiré de la bibliothèque", "Screen saver “{}” removed from the library", "已从库中移除屏幕保护程序「{}」", item.name));
    Ok(())
}

/// Réglages avancés : enregistrés, puis appliqués au moteur d'affichage.
#[tauri::command]
async fn set_advanced(app: AppHandle, advanced: store::Advanced) -> Res<()> {
    save_with(&app, |s| {
        s.advanced = advanced.checked();
        Ok(())
    })?;
    retune(&app);
    Ok(())
}

#[tauri::command]
async fn open_releases() -> Res<()> {
    update::open_page(update::RELEASES)
}

#[tauri::command]
async fn open_issues() -> Res<()> {
    update::open_page(update::ISSUES)
}

/// Raccourci qui bascule l'entrée d'un écran entre ses deux entrées choisies.
#[tauri::command]
async fn input_hotkey(app: AppHandle, key: String, hotkey: Option<String>) -> Res<()> {
    assign_hotkey(&app, &format!("{INPUT}{key}"), hotkey.clone())?;
    let name = display::name(&key);
    let what = match &hotkey {
        Some(h) => tr!("Raccourci {h} attribué au changement d'entrée de {name}", "Shortcut {h} assigned to switching the input of {name}", "已将快捷键 {h} 分配给 {name} 的输入源切换"),
        None => tr!("Raccourci de changement d'entrée de {name} retiré", "Input shortcut removed from {name}", "已移除 {name} 的输入源快捷键"),
    };
    note(&app, Level::Ok, Src::Window, &what);
    changed(&app);
    Ok(())
}

#[tauri::command]
async fn profile_include(app: AppHandle, id: String, setting: String, on: bool) -> Res<()> {
    if !store::EXTRAS.contains(&setting.as_str()) {
        return Err(t("Réglage inconnu", "Unknown setting", "未知设置").into());
    }
    save_with(&app, |s| {
        let p = s.get_mut(&id)?;
        if on {
            p.exclude.remove(&setting);
        } else {
            p.exclude.insert(setting);
        }
        Ok(())
    })?;
    changed(&app);
    Ok(())
}

#[tauri::command]
async fn profile_shortcut(app: AppHandle, id: String) -> Res<String> {
    let p = store(&app).get_mut(&id)?.clone();
    let path = store::desktop_shortcut(&p)?;
    note(&app, Level::Ok, Src::Window, &tr!("Raccourci du profil « {} » créé sur le bureau", "Desktop shortcut created for profile “{}”", "已为「{}」创建桌面快捷方式", p.name));
    Ok(path)
}

#[tauri::command]
async fn set_autostart(app: AppHandle, on: bool) -> Res<()> {
    let a = app.autolaunch();
    if on { a.enable() } else { a.disable() }.map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_tray_icon(app: AppHandle, name: String) -> Res<()> {
    if !TRAY_ICONS.iter().any(|i| i.0 == name) {
        return Err(t("Icône inconnue", "Unknown icon", "未知图标").into());
    }
    save_with(&app, |s| {
        s.tray = name;
        Ok(())
    })?;
    if let Some(tray) = app.tray_by_id("tray") {
        let _ = tray.set_icon(Some(tray_icon(&app)));
    }
    Ok(())
}

#[tauri::command]
async fn set_confirm(app: AppHandle, on: bool, secs: u64) -> Res<()> {
    save_with(&app, |s| {
        s.confirm = store::Confirm { on, secs: secs.clamp(5, 120) };
        Ok(())
    })
}

#[tauri::command]
async fn set_identify(app: AppHandle, lit: Option<u32>, dim: u32) -> Res<()> {
    save_with(&app, |s| {
        s.identify = store::Identify { lit, dim }.checked();
        Ok(())
    })
}

// ---------------------------------------------------------------- logique

/// État partagé de l'application.
fn state_of(app: &AppHandle) -> &App {
    app.state::<App>().inner()
}

/// Verrou des réglages. Jamais tenu pendant un appel à Tauri : voir `save_with`.
fn store(app: &AppHandle) -> MutexGuard<'_, store::Store> {
    lock(&state_of(app).store)
}

/// Modifie les réglages et les enregistre, sous le verrou, puis le relâche. Jamais
/// d'appel à Tauri dans `f` : le thread principal peut attendre ce verrou.
fn save_with<T>(app: &AppHandle, f: impl FnOnce(&mut store::Store) -> Res<T>) -> Res<T> {
    let mut s = store(app);
    let out = f(&mut s)?;
    let saved = s.save();
    drop(s);
    saved.map(|()| out)
}

/// « AORUS FO32U2 : 3840 × 2160 à 200 Hz », pour le journal.
fn mode_label(name: &str, w: u32, h: u32, hz: u32) -> String {
    tr!("{name} : {w} × {h} à {hz} Hz", "{name}: {w} × {h} at {hz} Hz", "{name}：{w} × {h}，{hz} Hz")
}

/// Applique les préférences DDC/CI et l'attente de WMI au moteur d'affichage.
fn retune(app: &AppHandle) {
    store(app).tune_engine();
}

/// Rattache les profils aux écrans dont Windows a changé l'identifiant de connecteur et
/// les préférences DDC/CI aux écrans branchés (`rekey.rs`), l'enregistre et le consigne.
/// Renvoie les écrans branchés.
fn follow_screens(app: &AppHandle) -> Vec<display::Seen> {
    let Ok(seen) = display::seen() else { return Vec::new() };
    let (moved, saved) = {
        let mut s = store(app);
        let moved = rekey::run(&mut s, &seen);
        let saved = if moved.any() { s.save() } else { Ok(()) };
        (moved, saved)
    };
    if !moved.keys.is_empty() {
        note(app, Level::Ok, Src::System, &rekey_text(&moved, &seen));
    }
    if let Err(e) = saved {
        note(app, Level::Error, Src::System, &e);
    }
    if moved.screens {
        retune(app);
        register_hotkeys(app);
    }
    recolor(app);
    seen
}

/// Profils de couleur choisis dans MonitorMG, réassociés aux écrans que Windows a oubliés :
/// un dock ou un autre port crée une nouvelle instance de l'écran, sans profil (`color.rs`).
/// Rien n'est fait pour un écran qui a déjà le sien.
fn recolor(app: &AppHandle) {
    // Réglages venus d'un autre PC (édition portable) sur un Windows sans ces API : rien à faire.
    if !color::available() {
        return;
    }
    let Ok(outputs) = display::outputs() else { return };
    let wanted: Vec<(display::Output, String)> = {
        let s = store(app);
        outputs
            .into_iter()
            .filter_map(|o| {
                let sc = s.screen(&o.key)?;
                let name = if o.hdr { sc.icc_hdr.clone() } else { sc.icc.clone() }?;
                Some((o, name))
            })
            .collect()
    };
    for (o, name) in wanted {
        if color::current(o.adapter, o.source, o.hdr).is_some_and(|c| c.eq_ignore_ascii_case(&name)) {
            continue;
        }
        let screen = display::name(&o.key);
        match color::assign(&o, &name) {
            Ok(()) => note(app, Level::Ok, Src::System, &tr!("Profil de couleur « {name} » réassocié à {screen}", "Color profile “{name}” reassigned to {screen}", "已将颜色配置文件「{name}」重新关联到 {screen}")),
            Err(e) => note(app, Level::Error, Src::System, &tr!("Profil de couleur « {name} » pour {screen} : échec. {e}", "Color profile “{name}” for {screen}: failed. {e}", "{screen} 的颜色配置文件「{name}」关联失败。{e}")),
        }
    }
}

/// Même rattachement, MonitorMG fermé : raccourci bureau ou ligne de commande.
fn follow_screens_alone(s: &mut store::Store, src: &str) {
    let Ok(seen) = display::seen() else { return };
    let moved = rekey::run(s, &seen);
    if moved.any() {
        if let Err(e) = s.save() {
            journal::write(Level::Error, src, &e);
        }
    }
    if !moved.keys.is_empty() {
        journal::write(Level::Ok, src, &rekey_text(&moved, &seen));
    }
}

/// Entrée du journal pour des écrans rattachés à leur nouveau connecteur.
fn rekey_text(moved: &rekey::Moved, seen: &[display::Seen]) -> String {
    let names = rekey::describe(moved, seen);
    tr!(
        "Windows a changé l'identifiant de connecteur de {names} : profils rattachés",
        "Windows changed the connector ID of {names}: profiles reattached", "Windows 更改了 {names} 的接口标识，已重新关联配置方案"
    )
}

/// Plage du curseur d'un réglage du panneau ; la plage complète s'il n'en a pas.
fn feature_range(sc: &store::Screen, code: u8) -> display::Range {
    sc.features.iter().find(|f| f.code == code).map_or(display::Range::FULL, |f| f.range)
}

/// Réglages liés à la luminosité : ils la suivent jusqu'à leur seuil, puis restent au maximum.
fn follow(app: &AppHandle, key: &str, pct: u32) {
    let Some(sc) = store(app).screen(key).cloned() else { return };
    follow_with(&sc, key, pct);
}

/// `follow`, avec des préférences déjà lues (ligne de commande, sans l'application).
fn follow_with(sc: &store::Screen, key: &str, pct: u32) {
    for f in sc.features.iter().filter(|f| f.linked && !sc.discrete(f.code) && f.code != display::VCP_POWER) {
        let _ = display::vcp_level(key, f.code, pct.min(f.stop) * 100 / f.stop.max(1), f.range);
    }
}

/// Allume, éteint (`Some`) ou bascule (`None`, d'après l'état lu) l'éclairage nocturne de
/// Windows, et le consigne.
fn toggle_night(app: &AppHandle, src: Src, on: Option<bool>) -> Res<()> {
    let on = match on {
        Some(on) => on,
        None => !nightlight::read().ok_or(t("Éclairage nocturne indisponible", "Night light unavailable", "夜间模式不可用"))?.on,
    };
    nightlight::set_on(on)?;
    let text = if on { t("Éclairage nocturne activé", "Night light turned on", "夜间模式已开启") } else { t("Éclairage nocturne désactivé", "Night light turned off", "夜间模式已关闭") };
    if matches!(src, Src::Hotkey) {
        osd::show(app, osd::Osd { glyph: osd::NIGHT, text: text.into(), level: None });
    }
    note(app, Level::Ok, src, text);
    Ok(())
}

/// Minutes depuis minuit -> « 21:30 ».
fn hhmm(min: u32) -> String {
    format!("{:02}:{:02}", min / 60, min % 60)
}

/// Nom de profil nettoyé : sans caractère de contrôle, 40 caractères au plus, jamais vide.
fn clean_name(name: &str) -> Res<String> {
    let n: String = name.trim().chars().filter(|c| !c.is_control()).take(40).collect();
    if n.is_empty() {
        Err(t("Donnez un nom au profil", "Give the profile a name", "请输入配置方案名称").into())
    } else {
        Ok(n)
    }
}

/// Nom d'un préréglage Win+P, pour le journal.
fn topology_label(kind: &str) -> &'static str {
    match kind {
        "extend" => t("étendre", "extend", "扩展"),
        "clone" => t("dupliquer", "duplicate", "复制"),
        "internal" => t("écran du PC uniquement", "PC screen only", "仅电脑屏幕"),
        "external" => t("deuxième écran uniquement", "second screen only", "仅第二屏幕"),
        _ => t("inconnue", "unknown", "未知"),
    }
}

/// Valeurs d'un réglage facultatif enregistrées dans un profil, écran par écran ; pour
/// les fenêtres, leur nombre. `names` : nom de chaque écran branché, par clé.
fn stored(p: &store::Profile, id: &str, names: &BTreeMap<&str, &str>) -> String {
    if id == store::WINDOWS {
        return match p.windows.len() {
            0 => String::new(),
            1 => t("1 fenêtre", "1 window", "1 个窗口").into(),
            n => tr!("{n} fenêtres", "{n} windows", "{n} 个窗口"),
        };
    }
    let s = &p.snap;
    let pct = |v: &u32| tr!("{v}{NNBSP}%", "{v}%", "{v}%");
    let list: Vec<(&String, String)> = match id {
        "scale" => s.scales.iter().map(|(k, v)| (k, pct(v))).collect(),
        "hdr" => s.hdr.iter().map(|(k, &on)| (k, if on { t("activé", "on", "已开启") } else { t("désactivé", "off", "已关闭") }.to_string())).collect(),
        _ => s.brightness.iter().map(|(k, v)| (k, pct(v))).collect(),
    };
    // Avec plusieurs écrans, chaque valeur dit à quel écran elle appartient.
    match list.as_slice() {
        [(_, v)] => v.clone(),
        _ => list.iter().map(|(k, v)| format!("{} {v}", names.get(k.as_str()).copied().unwrap_or(t("Écran", "Display", "显示器")))).collect::<Vec<_>>().join(", "),
    }
}

/// Avertissement des écrans d'un profil qui ne sont pas branchés ; vide s'il n'en manque aucun.
fn missing_text(n: usize) -> String {
    match n {
        0 => String::new(),
        1 => t("Un écran du profil n'est pas branché", "One display from the profile is not connected", "此方案中的一块显示器未连接").into(),
        n => tr!("{n} écrans du profil ne sont pas branchés", "{n} displays from the profile are not connected", "此方案中的 {n} 块显示器未连接"),
    }
}

/// Consigne une entrée dans l'activité, la transmet à l'interface et met à jour
/// l'infobulle de l'icône de notification.
fn note(app: &AppHandle, level: Level, src: Src, text: &str) {
    note_with(app, level, src, text, false);
}

/// `note`, avec `undo` : l'entrée propose « Annuler » dans la notification de la fenêtre.
fn note_with(app: &AppHandle, level: Level, src: Src, text: &str, undo: bool) {
    let e = journal::write_with(level, src.label(), text, undo);
    let _ = app.emit("activity", &e);
    if level != Level::Info {
        if let Some(t) = app.tray_by_id("tray") {
            let short: String = text.chars().take(100).collect();
            let _ = t.set_tooltip(Some(format!("MonitorMG\n{short}")));
        }
    }
}

/// Applique une modification d'affichage, la consigne dans l'activité et la rend
/// annulable. `risky` : la fenêtre de confirmation protège d'un écran noir.
/// Renvoie un avertissement éventuel (écrans absents d'un profil).
fn act(app: &AppHandle, src: Src, what: &str, risky: bool, f: impl FnOnce() -> Res<String>) -> Res<String> {
    let before = display::capture().ok();
    let r = match (&before, risky) {
        (Some(snap), true) => guarded(app, snap.clone(), f),
        _ => f(),
    };
    match &r {
        Ok(warn) => {
            let undoable = before.is_some();
            *lock(&state_of(app).undo) = before.map(|s| (s, what.to_string()));
            if warn.is_empty() {
                note_with(app, Level::Ok, src, what, undoable);
            } else {
                note_with(app, Level::Warn, src, &format!("{what}. {warn}"), undoable);
            }
        }
        Err(e) => note(app, Level::Error, src, &tr!("{what} : échec. {e}", "{what}: failed. {e}", "{what}失败。{e}")),
    }
    changed(app);
    r
}

/// `act` pour une modification demandée depuis la fenêtre.
fn from_window(app: &AppHandle, what: &str, risky: bool, f: impl FnOnce() -> Res<()>) -> Res<()> {
    act(app, Src::Window, what, risky, || f().map(|()| String::new())).map(drop)
}

/// `act` pour une modification demandée depuis le menu de notification.
fn from_menu(app: &AppHandle, what: &str, risky: bool, f: impl FnOnce() -> Res<()>) -> Res<String> {
    act(app, Src::Menu, what, risky, || f().map(|()| String::new()))
}

/// Applique un profil par `act()` : écrans renumérotés rattachés d'abord, confirmation si
/// l'action est manuelle, puis fenêtres remises en place une fois que Windows a fini de les
/// déplacer. Renvoie l'avertissement des écrans absents.
fn apply_profile(app: &AppHandle, src: Src, id: &str) -> Res<String> {
    // Écrans renumérotés par Windows depuis le dernier branchement : rattachés d'abord.
    follow_screens(app);
    let p = store(app).get_mut(id)?.clone();
    let extras = p.extras();
    let windows = p.placed_windows().to_vec();
    let (name, snap) = (p.name, p.snap);
    let what = match src {
        Src::Plug => tr!("Profil « {name} » appliqué au branchement", "Profile “{name}” applied on connect", "已在连接显示器时应用「{name}」"),
        Src::Schedule => tr!("Profil « {name} » appliqué à l'heure prévue", "Profile “{name}” applied on schedule", "已按计划应用「{name}」"),
        Src::Power => tr!("Profil « {name} » appliqué au changement d'alimentation", "Profile “{name}” applied on power change", "已在电源状态变化时应用「{name}」"),
        Src::Program => tr!("Profil « {name} » appliqué au lancement de son programme", "Profile “{name}” applied when its program started", "已在程序启动时应用「{name}」"),
        _ => tr!("Profil « {name} » appliqué", "Profile “{name}” applied", "已应用配置方案「{name}」"),
    };
    // Un profil peut laisser les écrans noirs : confirmé comme un changement de mode.
    // En attendant, Windows ne l'enregistre pas : rebrancher les écrans rend la
    // disposition d'avant, au lieu de réappliquer celle qui ne s'affiche pas.
    let guard = src.manual() && store(app).confirm.on;
    let r = act(app, src, &what, guard, || display::restore(&snap, extras, !guard).map(missing_text));
    if r.is_ok() && !windows.is_empty() {
        let app = app.clone();
        thread::spawn(move || {
            thread::sleep(WINDOWS_SETTLE);
            let n = placement::restore(&windows);
            note(&app, Level::Info, Src::System, &tr!("{n} fenêtre(s) remise(s) en place", "{n} window(s) put back in place", "已恢复 {n} 个窗口的位置"));
        });
    }
    r
}

/// Rétablit l'affichage d'avant la dernière modification ; ce retour s'annule à son tour.
fn undo_last(app: &AppHandle, src: Src) -> Res<()> {
    let Some((snap, what)) = lock(&state_of(app).undo).take() else {
        return Err(t("Rien à annuler", "Nothing to undo", "没有可撤销的操作").into());
    };
    act(app, src, &tr!("Annulé : {what}", "Undone: {what}", "已撤销：{what}"), false, || display::restore(&snap, display::Extras::UNDO, true).map(|_| String::new())).map(drop)
}

/// Hors de la fenêtre, une erreur ou un avertissement doit rester visible.
fn outcome(app: &AppHandle, r: Res<String>) {
    match r {
        Err(e) => report(app, &e),
        Ok(m) if !m.is_empty() => report(app, &m),
        _ => {}
    }
}

/// Un thread qui exécute `f` une fois le calme revenu : chaque signal envoyé repousse
/// l'exécution de `delay`, une rafale ne la déclenche qu'une fois.
fn debounce(delay: Duration, f: impl Fn() + Send + 'static) -> mpsc::Sender<()> {
    let (tx, rx) = mpsc::channel::<()>();
    thread::spawn(move || {
        while rx.recv().is_ok() {
            while rx.recv_timeout(delay).is_ok() {}
            f();
        }
    });
    tx
}

/// Relit la luminosité en arrière-plan. DDC/CI est lent et chaque lecture occupe le
/// bus de l'écran : au plus une lecture toutes les 5 s, sauf au branchement.
fn read_brightness(app: &AppHandle, force: bool) {
    {
        let mut last = lock(&LAST_READ);
        if !force && last.is_some_and(|t| t.elapsed() < Duration::from_secs(5)) {
            return;
        }
        if READING.swap(true, Ordering::SeqCst) {
            return;
        }
        *last = Some(Instant::now());
    }
    let app = app.clone();
    thread::spawn(move || {
        // Drapeau remis même si la relecture panique : sinon plus aucune relecture.
        struct Done;
        impl Drop for Done {
            fn drop(&mut self) {
                READING.store(false, Ordering::SeqCst);
            }
        }
        let changed = {
            let _done = Done;
            display::read_brightness()
        };
        if changed {
            self::changed(&app); // le menu de notification aussi, pas seulement la fenêtre
        }
    });
}

/// Erreur d'une action lancée hors de la fenêtre (menu, raccourci clavier). Fenêtre
/// ouverte, l'activité l'affiche déjà ; sinon une boîte de dialogue la rend visible.
fn report(app: &AppHandle, msg: &str) {
    if app.get_webview_window("main").is_none() {
        store::alert(msg);
    }
}

/// Applique un réglage risqué (écran noir possible). Sans confirmation dans le
/// délai choisi, on revient à `snap`, comme le fait Windows.
/// L'utilisateur peut couper cette sécurité dans les paramètres.
fn guarded<T>(app: &AppHandle, snap: display::Snapshot, f: impl FnOnce() -> Res<T>) -> Res<T> {
    let c = store(app).confirm;
    if !c.on {
        // Confirmation coupée entre-temps : rien à attendre, Windows l'enregistre.
        let out = f();
        display::persist();
        return out;
    }
    let mut pending = lock(&state_of(app).pending);
    // Une confirmation déjà en cours garde l'état d'origine comme point de retour.
    let snap = pending.as_ref().map_or(snap, |p| p.snap.clone());
    let out = f()?;
    if let Some(p) = pending.take() {
        let _ = p.tx.send(Decision::Replaced);
    }
    let (tx, rx) = mpsc::channel();
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    *pending = Some(Pending { id, tx, snap: snap.clone() });
    drop(pending);
    show_confirm(app, c.secs);
    let app = app.clone();
    thread::spawn(move || {
        let why = match rx.recv_timeout(Duration::from_secs(c.secs)) {
            Ok(Decision::Keep) => None,
            Ok(Decision::Revert) => Some(t("à votre demande", "at your request", "手动还原")),
            Ok(Decision::Replaced) | Err(mpsc::RecvTimeoutError::Disconnected) => return,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                let mut p = lock(&state_of(&app).pending);
                if p.as_ref().map(|p| p.id) != Some(id) {
                    return;
                }
                p.take();
                drop(p);
                Some(t("sans confirmation", "no confirmation", "未确认"))
            }
        };
        if let Some(w) = app.get_webview_window("confirm") {
            let _ = w.destroy();
        }
        match why.map(|why| (why, display::restore(&snap, display::Extras::UNDO, true))) {
            None => {
                display::persist();
                note(&app, Level::Info, Src::System, t("Changement conservé", "Change kept", "已保留更改"));
            }
            Some((why, Ok(_))) => {
                lock(&state_of(&app).undo).take();
                note(&app, Level::Warn, Src::System, &tr!("Affichage précédent rétabli ({why})", "Previous display settings restored ({why})", "已恢复之前的显示设置（{why}）"));
            }
            Some((_, Err(e))) => {
                note(&app, Level::Error, Src::System, &tr!("Retour à l'affichage précédent impossible. {e}", "Can't restore the previous display settings. {e}", "无法恢复之前的显示设置。{e}"));
                report(&app, &tr!("Retour impossible : {e}", "Can't revert: {e}", "无法还原：{e}"));
            }
        }
        changed(&app);
    });
    Ok(out)
}

// ---------------------------------------------------------------- démarrage

/// MonitorMG tourne-t-il déjà ? Même repère que le greffon d'instance unique.
fn running(identifier: &str) -> bool {
    let wide = |s: String| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (class, title) = (wide(format!("{identifier}-sic")), wide(format!("{identifier}-siw")));
    unsafe { FindWindowW(PCWSTR(class.as_ptr()), PCWSTR(title.as_ptr())) }.is_ok_and(|h| !h.is_invalid())
}

/// Second lancement. Un raccourci bureau (`--profile`) applique son profil ici, avec les
/// réglages DDC/CI, le journal, l'annulation et le verrou du bus ; sinon on montre la fenêtre.
fn second_instance(app: &AppHandle, args: Vec<String>) {
    let Some(Ok(cmd)) = cli::parse(&args) else { return show_main(app) };
    let app = app.clone();
    // Le message arrive sur le thread principal : le travail se fait ailleurs.
    thread::spawn(move || cli::run(&app, cmd));
}

/// Raccourci bureau quand MonitorMG ne tourne pas : applique le profil puis quitte.
fn apply_from_desktop(id: &str) {
    let desk = Src::Desktop.label();
    let mut s = store::Store::load();
    follow_screens_alone(&mut s, desk);
    // Préférences DDC/CI comprises : écran bloqué, plage et code de la luminosité.
    s.tune_engine();
    let Some(p) = s.profiles.iter().find(|p| p.id == id || p.name == id) else {
        let e = tr!("Profil « {id} » introuvable", "Profile “{id}” not found", "找不到配置方案「{id}」");
        journal::write(Level::Error, desk, &e);
        store::alert(&e);
        return;
    };
    let what = tr!("Profil « {} » appliqué", "Profile “{}” applied", "已应用配置方案「{}」", p.name);
    let r = display::restore(&p.snap, p.extras(), true);
    if r.is_ok() && !p.placed_windows().is_empty() {
        thread::sleep(WINDOWS_SETTLE);
        placement::restore(p.placed_windows());
    }
    match r {
        Ok(0) => {
            journal::write(Level::Ok, desk, &what);
        }
        Ok(n) => {
            let m = format!("{what}. {}", missing_text(n));
            journal::write(Level::Warn, desk, &m);
            store::alert(&m);
        }
        Err(e) => {
            journal::write(Level::Error, desk, &tr!("{what} : échec. {e}", "{what}: failed. {e}", "{what}失败。{e}"));
            store::alert(&tr!("Le profil « {} » n'a pas pu être appliqué.\n\n{e}", "Profile “{}” couldn't be applied.\n\n{e}", "无法应用配置方案「{}」。\n\n{e}", p.name));
        }
    }
}

/// Version, édition, Windows et écrans au démarrage : le début de tout diagnostic.
fn log_startup() {
    let mode = if store::portable() { " (portable)" } else { "" };
    journal::write(Level::Info, Src::System.label(), &tr!("MonitorMG {VERSION}{mode} démarré, {}", "MonitorMG {VERSION}{mode} started, {}", "MonitorMG {VERSION}{mode} 已启动，{}", store::windows_version()));
    if let Ok(ms) = display::monitors() {
        let list: Vec<String> = ms
            .iter()
            .map(|m| match m.active {
                true => format!("{} {}×{} {} Hz ({})", m.name, m.w, m.h, m.hz, m.connector),
                false => tr!("{} désactivé ({})", "{} disabled ({})", "{} 已停用（{}）", m.name, m.connector),
            })
            .collect();
        journal::write(Level::Info, Src::System.label(), &tr!("Écrans : {}", "Displays: {}", "显示器：{}", list.join(", ")));
    }
}

/// Point d'entrée. Une commande en ligne est traitée ici, seule si MonitorMG ne tourne pas,
/// sinon transmise à l'instance lancée ; sans commande, l'application démarre, dans la zone
/// de notification seulement avec `--minimized` (lancement avec Windows).
fn main() {
    // Une erreur interne laisse une trace dans le journal, même sans console.
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        journal::write(Level::Error, Src::System.label(), &tr!("Erreur interne : {info}", "Internal error: {info}", "内部错误：{info}"));
        default_hook(info);
    }));

    let args: Vec<String> = std::env::args().collect();
    let context = tauri::generate_context!();
    // Lancé par Windows comme économiseur d'écran (MonitorMG.scr), ou pour son aperçu.
    if let Some(mode) = saver::mode(&args) {
        return saver::run(mode, context);
    }
    match cli::parse(&args) {
        Some(Err(e)) => return cli::refuse(&e),
        // L'état se lit ici même : la sortie standard est celle de ce processus.
        Some(Ok(cli::Cmd::Json)) => return cli::print_state(),
        // MonitorMG déjà lancé : le greffon d'instance unique lui transmet la commande.
        Some(Ok(cmd)) if !running(&context.config().identifier) => return cli::alone(cmd),
        _ => {}
    }
    let hidden = args.iter().any(|a| a == "--minimized");

    let built = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| second_instance(app, args)))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, sc, e| {
                    if e.state == ShortcutState::Pressed {
                        on_hotkey(app, sc);
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--minimized"])))
        .manage(App { store: Mutex::new(store::Store::load()), pending: Mutex::new(None), undo: Mutex::new(None) })
        .invoke_handler(tauri::generate_handler![
            state,
            set_enabled,
            set_primary,
            set_positions,
            set_mode,
            set_rotation,
            set_scale,
            set_hdr,
            set_color_profile,
            color_import,
            set_brightness,
            ddc_caps,
            ddc_values,
            ddc_set,
            ddc_power,
            set_screen,
            set_panel,
            screens_off_now,
            open_main,
            flyout_fit,
            set_topology,
            undo,
            activity,
            diagnostic,
            open_data_dir,
            identify_cmd,
            confirm,
            profile_save,
            profile_update,
            profile_rename,
            profile_delete,
            profile_move,
            profile_apply,
            profile_hotkey,
            action_hotkey,
            profile_auto,
            profile_triggers,
            set_schedule,
            input_hotkey,
            set_updates,
            check_update,
            open_releases,
            open_issues,
            download_update,
            install_update,
            set_auto_update,
            set_advanced,
            night_on,
            night_strength,
            night_schedule,
            windows_settings,
            power_state,
            power_set,
            saver_state,
            saver_active,
            saver_choose,
            saver_timeout,
            saver_secure,
            saver_options,
            saver_preview,
            saver_configure,
            saver_import,
            saver_image,
            saver_edit,
            saver_remove,
            profile_include,
            profile_shortcut,
            set_autostart,
            set_confirm,
            set_identify,
            set_tray_icon,
        ])
        .setup(move |app| {
            let h = app.handle().clone();
            log_startup();
            follow_screens(&h);
            TrayIconBuilder::with_id("tray")
                .icon(tray_icon(&h))
                .tooltip("MonitorMG")
                .menu(&tray_menu(&h, &MenuData::read(&h))?)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| {
                    let (app, id) = (app.clone(), e.id().0.clone());
                    thread::spawn(move || menu_action(&app, &id));
                })
                .on_tray_icon_event(|tray, e| match e {
                    TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } => toggle_flyout(tray.app_handle()),
                    TrayIconEvent::DoubleClick { button: MouseButton::Left, .. } => show_main(tray.app_handle()),
                    _ => {}
                })
                .build(app)?;
            let refused = register_hotkeys(&h);
            if !refused.is_empty() {
                journal::write(Level::Warn, Src::System.label(), &tr!("{} raccourci(s) clavier refusé(s) par Windows", "{} keyboard shortcut(s) refused by Windows", "Windows 拒绝了 {} 个键盘快捷键", refused.len()));
            }
            retune(&h);
            display::enable_soft();
            read_brightness(&h, true);
            watch_displays(h.clone());
            auto::start(h.clone());
            auto::watch_programs(h.clone());
            update::watch(h.clone());
            let night = h.clone();
            nightlight::watch(move || changed(&night));
            thread::spawn(saver::refresh);
            if !hidden {
                show_main(&h);
            }
            Ok(())
        })
        .build(context);

    match built {
        // Fermer la fenêtre ne quitte pas : l'application reste dans la zone de notification.
        Ok(app) => app.run(|_, e| {
            if let RunEvent::ExitRequested { code: None, api, .. } = e {
                api.prevent_exit();
            }
        }),
        Err(e) => {
            journal::write(Level::Error, Src::System.label(), &tr!("Démarrage impossible : {e}", "Can't start: {e}", "无法启动：{e}"));
            store::alert(&tr!("MonitorMG n'a pas pu démarrer.\n\n{e}", "MonitorMG couldn't start.\n\n{e}", "MonitorMG 无法启动。\n\n{e}"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_names_are_cleaned() {
        assert_eq!(clean_name("  Bureau\n "), Ok("Bureau".into()));
        assert!(clean_name("   ").is_err());
        assert_eq!(clean_name(&"x".repeat(60)).map(|n| n.chars().count()), Ok(40));
    }

    #[test]
    fn only_user_actions_wait_for_confirmation() {
        assert!(Src::Window.manual() && Src::Menu.manual() && Src::Hotkey.manual() && Src::Desktop.manual());
        assert!(!Src::Plug.manual() && !Src::Schedule.manual() && !Src::Power.manual() && !Src::Program.manual());
    }

    #[test]
    fn profile_values_name_their_screens() {
        let p: store::Profile = serde_json::from_str(r#"{"id":"1","name":"x","sig":"","tiles":[],"snap":{"paths":[],"modes":[],"adapters":{},"scales":{"a":150,"b":200},"brightness":{"a":40}}}"#).unwrap();
        let names = BTreeMap::from([("a", "AORUS FO32U2")]);
        // Un seul écran : sa valeur seule ; plusieurs : chacune avec son écran, « Écran » s'il est débranché.
        assert_eq!(stored(&p, "brightness", &names), tr!("40{NNBSP}%", "40%", "40%"));
        assert_eq!(stored(&p, "scale", &names), tr!("AORUS FO32U2 150{NNBSP}%, Écran 200{NNBSP}%", "AORUS FO32U2 150%, Display 200%", "AORUS FO32U2 150%, 显示器 200%"));
        assert_eq!(stored(&p, "hdr", &names), "");
    }

    #[test]
    fn missing_screens_are_worded() {
        assert_eq!(missing_text(0), "");
        assert_eq!(missing_text(2), tr!("2 écrans du profil ne sont pas branchés", "2 displays from the profile are not connected", "此方案中的 2 块显示器未连接"));
    }
}
