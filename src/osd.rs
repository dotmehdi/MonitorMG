//! Indicateur à l'écran : quand un raccourci agit (luminosité, entrée, éclairage nocturne,
//! profil), une petite fenêtre en bas au centre de l'écran sous la souris montre l'effet,
//! puis s'efface. Fenêtre native dessinée en GDI, pas de WebView : rien à charger, aucun
//! processus de plus. Elle appartient au thread de surveillance (`watch.rs`), qui a déjà
//! sa boucle de messages ; créée une fois, elle est ensuite seulement cachée. Rien ne
//! tourne quand elle est cachée : la minuterie ne vit que pendant l'affichage.

use super::*;
use std::cell::{Cell, RefCell};
use std::sync::Once;
use windows::Win32::Foundation::{COLORREF, POINT, RECT};
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND, DWM_WINDOW_CORNER_PREFERENCE};
use windows::Win32::Graphics::Gdi::{
    BeginPaint, BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateFontW, CreateSolidBrush, DeleteDC, DeleteObject, DrawTextW, EndPaint, FillRect, GetMonitorInfoW, InvalidateRect,
    MonitorFromPoint, SelectObject, SetBkMode, SetTextColor, CLEARTYPE_QUALITY, DEFAULT_CHARSET, DT_CENTER, DT_END_ELLIPSIS, DT_LEFT, DT_NOPREFIX, DT_RIGHT, DT_SINGLELINE, DT_VCENTER,
    FW_NORMAL, FW_SEMIBOLD, HDC, MONITORINFO, MONITOR_DEFAULTTOPRIMARY, PAINTSTRUCT, SRCCOPY, TRANSPARENT,
};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};

/// Message qui demande au thread de surveillance d'afficher l'indicateur.
pub(crate) const WM_OSD: u32 = WM_APP + 2;
/// Glyphes de Segoe MDL2 Assets (présente sous Windows 10 et 11).
pub(crate) const BRIGHTNESS: char = '\u{E706}';
pub(crate) const NIGHT: char = '\u{E708}';
pub(crate) const INPUT: char = '\u{E8AB}';
pub(crate) const PROFILE: char = '\u{E7F4}';
/// Durée d'affichage, relancée à chaque appui.
const SHOWN_MS: u32 = 1600;
const TIMER: usize = 1;

/// Ce que montre l'indicateur : un glyphe, puis une jauge (`level`, en %) ou un texte.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Osd {
    pub glyph: char,
    pub text: String,
    pub level: Option<u32>,
}

/// Prochain affichage, déposé par le thread du raccourci pour le thread de surveillance.
static NEXT: Mutex<Option<Osd>> = Mutex::new(None);

thread_local! {
    static WINDOW: Cell<isize> = const { Cell::new(0) };
    /// Affichage en cours et façon de le dessiner : échelle, thème sombre, couleur d'accent.
    static SHOWN: RefCell<Option<(Osd, f32, bool, COLORREF)>> = const { RefCell::new(None) };
}

/// Montre `osd` si l'indicateur est activé (Paramètres). Sans fenêtre de surveillance
/// (raccourci bureau, ligne de commande seule), rien ne s'affiche.
pub(crate) fn show(app: &AppHandle, osd: Osd) {
    if !store(app).panel.osd {
        return;
    }
    let h = WATCHER.load(Ordering::SeqCst);
    if h != 0 {
        *lock(&NEXT) = Some(osd);
        let _ = unsafe { PostMessageW(Some(HWND(h as *mut _)), WM_OSD, WPARAM(0), LPARAM(0)) };
    }
}

/// Position du pointeur, pour choisir l'écran où montrer l'indicateur.
pub(crate) fn cursor() -> (i32, i32) {
    let mut p = POINT::default();
    let _ = unsafe { GetCursorPos(&mut p) };
    (p.x, p.y)
}

/// « #4cc2ff » -> COLORREF (0x00BBGGRR) ; bleu de Windows si la valeur est illisible.
fn colorref(hex: &str) -> COLORREF {
    let v = u32::from_str_radix(hex.trim_start_matches('#'), 16).unwrap_or(0x0078D4);
    COLORREF(((v & 0xFF) << 16) | (v & 0xFF00) | ((v >> 16) & 0xFF))
}

/// Taille (largeur, hauteur) et coin haut gauche de l'indicateur, en pixels, centré en bas
/// de la zone de travail `work` (sans la barre des tâches), à l'échelle `scale`.
fn place(work: (i32, i32, i32, i32), scale: f32) -> (i32, i32, i32, i32) {
    let px = |v: f32| (v * scale).round() as i32;
    let (w, h) = (px(272.0), px(48.0));
    let (left, _, right, bottom) = work;
    (left + (right - left - w) / 2, bottom - h - px(24.0), w, h)
}

/// Affiche ce que `show` a déposé. À appeler sur le thread de surveillance : une fenêtre
/// appartient au thread qui la crée.
pub(crate) fn sync() {
    let Some(osd) = lock(&NEXT).take() else { return };
    static CLASS: Once = Once::new();
    let class = w!("MonitorMGOsd");
    let inst = unsafe { GetModuleHandleW(None) }.unwrap_or_default();
    CLASS.call_once(|| unsafe {
        // Ombre légère, comme les menus de Windows.
        RegisterClassW(&WNDCLASSW { style: CS_DROPSHADOW, lpfnWndProc: Some(osd_proc), hInstance: inst.into(), lpszClassName: class, ..Default::default() });
    });
    let h = match WINDOW.get() {
        0 => {
            // Hors de la barre des tâches et d'Alt+Tab, jamais actif, toujours au-dessus.
            let style = WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
            let Ok(h) = (unsafe { CreateWindowExW(style, class, w!("MonitorMG"), WS_POPUP, 0, 0, 0, 0, None, None, Some(inst.into()), None) }) else { return };
            // Coins arrondis de Windows 11 (sans effet sous Windows 10).
            let round = DWMWCP_ROUND;
            let _ = unsafe { DwmSetWindowAttribute(h, DWMWA_WINDOW_CORNER_PREFERENCE, &round as *const DWM_WINDOW_CORNER_PREFERENCE as _, size_of::<DWM_WINDOW_CORNER_PREFERENCE>() as u32) };
            WINDOW.set(h.0 as isize);
            h
        }
        h => HWND(h as *mut _),
    };
    let (x, y) = cursor();
    let monitor = unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTOPRIMARY) };
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let _ = unsafe { GetMonitorInfoW(monitor, &mut info) };
    let (mut dx, mut dy) = (96u32, 96u32);
    let _ = unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dx, &mut dy) };
    let scale = dx as f32 / 96.0;
    let r = info.rcWork;
    let (left, top, w, h_px) = place((r.left, r.top, r.right, r.bottom), scale);
    let dark = !store::light_apps();
    let (on_dark, on_light) = store::accent();
    SHOWN.set(Some((osd, scale, dark, colorref(if dark { &on_dark } else { &on_light }))));
    unsafe {
        let _ = SetWindowPos(h, Some(HWND_TOPMOST), left, top, w, h_px, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        let _ = InvalidateRect(Some(h), None, false);
        SetTimer(Some(h), TIMER, SHOWN_MS, None);
    }
}

unsafe extern "system" fn osd_proc(h: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_PAINT => {
            paint(h);
            LRESULT(0)
        }
        // Tout est repeint d'un coup, sur un tampon : pas d'effacement, pas de scintillement.
        WM_ERASEBKGND => LRESULT(1),
        WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
        // Fin de l'affichage, ou pointeur dessus : l'indicateur s'efface.
        WM_TIMER | WM_MOUSEMOVE => {
            let _ = KillTimer(Some(h), TIMER);
            let _ = ShowWindow(h, SW_HIDE);
            LRESULT(0)
        }
        _ => DefWindowProcW(h, msg, wp, lp),
    }
}

/// Police de l'interface ou des glyphes, à la taille `px` (pixels à l'échelle 1).
unsafe fn font(px: f32, scale: f32, weight: i32, face: PCWSTR) -> windows::Win32::Graphics::Gdi::HFONT {
    CreateFontW(-(px * scale).round() as i32, 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET, Default::default(), Default::default(), CLEARTYPE_QUALITY, Default::default(), face)
}

unsafe fn fill(dc: HDC, r: RECT, c: COLORREF) {
    let b = CreateSolidBrush(c);
    FillRect(dc, &r, b);
    let _ = DeleteObject(b.into());
}

unsafe fn text(dc: HDC, s: &str, mut r: RECT, flags: windows::Win32::Graphics::Gdi::DRAW_TEXT_FORMAT) {
    let mut w: Vec<u16> = s.encode_utf16().collect();
    DrawTextW(dc, &mut w, &mut r, flags | DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX);
}

/// Pourcentage affiché, avec l'espace fine insécable du français.
fn percent(level: u32) -> String {
    match store::language() {
        store::Language::French => format!("{level}\u{202f}%"),
        _ => format!("{level}%"),
    }
}

/// Dessine l'indicateur : fond, glyphe, puis jauge et valeur, ou texte. Couleurs des
/// menus de Windows 11, accent de Windows pour la jauge.
unsafe fn paint(h: HWND) {
    let mut ps = PAINTSTRUCT::default();
    let dc = BeginPaint(h, &mut ps);
    let mut rc = RECT::default();
    let _ = GetClientRect(h, &mut rc);
    let (w, hh) = (rc.right, rc.bottom);
    let mem = CreateCompatibleDC(Some(dc));
    let bmp = CreateCompatibleBitmap(dc, w, hh);
    let old_bmp = SelectObject(mem, bmp.into());
    SHOWN.with_borrow(|shown| {
        let Some((osd, s, dark, accent)) = shown else { return };
        let px = |v: f32| (v * s).round() as i32;
        let (bg, fg, track) = if *dark { (COLORREF(0x2C2C2C), COLORREF(0xFFFFFF), COLORREF(0x6B6B6B)) } else { (COLORREF(0xF9F9F9), COLORREF(0x1A1A1A), COLORREF(0xC4C4C4)) };
        fill(mem, rc, bg);
        SetBkMode(mem, TRANSPARENT);
        SetTextColor(mem, fg);
        let icons = font(16.0, *s, FW_NORMAL.0 as i32, w!("Segoe MDL2 Assets"));
        let ui = font(14.0, *s, FW_SEMIBOLD.0 as i32, w!("Segoe UI"));
        let old_font = SelectObject(mem, icons.into());
        text(mem, &osd.glyph.to_string(), RECT { left: px(14.0), top: 0, right: px(38.0), bottom: hh }, DT_CENTER);
        SelectObject(mem, ui.into());
        match osd.level {
            Some(level) => {
                // Jauge : piste, partie remplie à l'accent, valeur à droite.
                let (left, right) = (px(52.0), w - px(64.0));
                let (top, bottom) = (hh / 2 - px(2.0), hh / 2 + px(2.0));
                fill(mem, RECT { left, top, right, bottom }, track);
                let filled = left + ((right - left) as f32 * level.min(100) as f32 / 100.0).round() as i32;
                fill(mem, RECT { left, top, right: filled, bottom }, *accent);
                text(mem, &percent(level), RECT { left: right + px(8.0), top: 0, right: w - px(14.0), bottom: hh }, DT_RIGHT);
            }
            None => text(mem, &osd.text, RECT { left: px(52.0), top: 0, right: w - px(16.0), bottom: hh }, DT_LEFT | DT_END_ELLIPSIS),
        }
        SelectObject(mem, old_font);
        let _ = DeleteObject(icons.into());
        let _ = DeleteObject(ui.into());
    });
    let _ = BitBlt(dc, 0, 0, w, hh, Some(mem), 0, 0, SRCCOPY);
    SelectObject(mem, old_bmp);
    let _ = DeleteObject(bmp.into());
    let _ = DeleteDC(mem);
    let _ = EndPaint(h, &ps);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indicator_sits_centered_above_the_taskbar() {
        // Écran 4K à 200 %, barre des tâches de 96 px en bas.
        assert_eq!(place((0, 0, 3840, 2064), 2.0), (1648, 1920, 544, 96));
        // Écran à gauche de l'écran principal, à 100 %.
        assert_eq!(place((-1920, 0, 0, 1040), 1.0), (-1096, 968, 272, 48));
        assert_eq!(colorref("#4cc2ff"), COLORREF(0x00FF_C24C));
        assert_eq!(colorref("pas une couleur"), COLORREF(0x00D4_7800));
    }

    /// Coût de l'indicateur, à lire dans la sortie : objets GDI et USER avant, pendant et
    /// après 200 affichages (une fuite les ferait grimper), et des pauses pour mesurer de
    /// l'extérieur la mémoire et le processeur du processus.
    #[test]
    #[ignore]
    fn cost() {
        use windows::Win32::System::Threading::{GetCurrentProcess, GetGuiResources, GR_GDIOBJECTS, GR_USEROBJECTS};
        let gui = || unsafe { (GetGuiResources(GetCurrentProcess(), GR_GDIOBJECTS), GetGuiResources(GetCurrentProcess(), GR_USEROBJECTS)) };
        let pump = |ms: u64| {
            let start = Instant::now();
            let mut msg = MSG::default();
            while start.elapsed() < Duration::from_millis(ms) {
                unsafe {
                    while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                        DispatchMessageW(&msg);
                    }
                }
                thread::sleep(Duration::from_millis(5));
            }
        };
        println!("pid {} ; avant : GDI et USER {:?}", std::process::id(), gui());
        thread::sleep(Duration::from_secs(4));
        for i in 0..200u32 {
            let osd = if i % 2 == 0 { Osd { glyph: BRIGHTNESS, text: String::new(), level: Some(i % 101) } } else { Osd { glyph: NIGHT, text: "Éclairage nocturne activé".into(), level: None } };
            *lock(&NEXT) = Some(osd);
            sync();
            pump(20);
        }
        println!("après 200 affichages : GDI et USER {:?}", gui());
        pump(2000);
        println!("caché : GDI et USER {:?}", gui());
        thread::sleep(Duration::from_secs(6));
    }

    /// Affiche l'indicateur sur l'écran sous la souris, pour le regarder : jauge, puis
    /// texte, chacun `OSD_DEMO_S` secondes (2 par défaut).
    #[test]
    #[ignore]
    fn demo() {
        let secs: u64 = std::env::var("OSD_DEMO_S").ok().and_then(|v| v.parse().ok()).unwrap_or(2);
        for osd in [Osd { glyph: BRIGHTNESS, text: String::new(), level: Some(60) }, Osd { glyph: NIGHT, text: "Éclairage nocturne activé".into(), level: None }] {
            for _ in 0..secs {
                // Reposé chaque seconde : sa minuterie l'effacerait au bout de 1,6 s.
                *lock(&NEXT) = Some(osd.clone());
                sync();
                let start = Instant::now();
                let mut msg = MSG::default();
                while start.elapsed() < Duration::from_secs(1) {
                    unsafe {
                        while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                            DispatchMessageW(&msg);
                        }
                    }
                    thread::sleep(Duration::from_millis(15));
                }
            }
        }
    }
}
