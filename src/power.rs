//! Écran et veille, boutons et capot : les réglages du mode d'alimentation actif de Windows
//! (Paramètres > Système > Alimentation, et « Choisir l'action des boutons d'alimentation »
//! du Panneau de configuration), lus et écrits par l'API de gestion de l'alimentation
//! (powrprof). Chaque réglage a deux valeurs, sur secteur et sur batterie ; Windows les
//! applique quand le mode est réactivé, comme le fait sa page de paramètres.

use crate::display::Res;
use crate::store::t;
use serde::Serialize;
use std::collections::BTreeMap;
use windows::core::GUID;
use windows::Win32::Foundation::{LocalFree, HLOCAL};
use windows::Win32::System::Power::*;

const VIDEO: GUID = GUID::from_u128(0x7516b95f_f776_4464_8c53_06167f40cc99);
const SLEEP: GUID = GUID::from_u128(0x238c9fa8_0aad_41ed_83f4_97be242c8f20);
const BUTTONS: GUID = GUID::from_u128(0x4f971e89_eebd_4455_a8de_9e59040e7347);

/// Réglages repris : nom, sous-groupe et réglage de Windows, plus grande valeur admise
/// (`None` : délai en secondes, 0 pour jamais).
const SETTINGS: [(&str, GUID, GUID, Option<u32>); 6] = [
    ("display", VIDEO, GUID::from_u128(0x3c0bc021_c8a8_4e07_a973_6b14cbcb2b7e), None),
    ("sleep", SLEEP, GUID::from_u128(0x29f6c1db_86da_48c5_9fdb_f2b67b1f44da), None),
    ("hibernate", SLEEP, GUID::from_u128(0x9d7815a6_7ee4_497e_8888_515a05f02364), None),
    // Actions : 0 ne rien faire, 1 veille, 2 veille prolongée, 3 arrêter, 4 éteindre l'écran
    // (boutons seulement).
    ("lid", BUTTONS, GUID::from_u128(0x5ca83367_6e45_459f_a27b_476b1d01c936), Some(3)),
    ("button", BUTTONS, GUID::from_u128(0x7648efa3_dd9c_4e3e_b566_50f929386280), Some(4)),
    ("sleep_button", BUTTONS, GUID::from_u128(0x96996bc0_ad50_47ec_923b_6f41874dd9eb), Some(4)),
];

/// Ce que montre la page Alimentation.
#[derive(Serialize)]
pub struct Power {
    /// Nom du mode d'alimentation actif (« Utilisation normale »).
    pub plan: String,
    pub battery: bool,
    pub lid: bool,
    pub button: bool,
    pub sleep_button: bool,
    /// Veille possible (S1 à S3, ou veille moderne) ; Windows la refuse sinon, par exemple
    /// quand l'hyperviseur est actif.
    pub can_sleep: bool,
    pub can_hibernate: bool,
    /// Réglage -> (sur secteur, sur batterie).
    pub values: BTreeMap<&'static str, (u32, u32)>,
}

/// Mode d'alimentation actif.
fn active() -> Res<GUID> {
    let mut p: *mut GUID = std::ptr::null_mut();
    unsafe { PowerGetActiveScheme(None, &mut p) }.ok().map_err(|e| e.message())?;
    let g = unsafe { *p };
    unsafe { LocalFree(Some(HLOCAL(p.cast()))) };
    Ok(g)
}

fn friendly_name(scheme: &GUID) -> String {
    let mut size = 0u32;
    let _ = unsafe { PowerReadFriendlyName(None, Some(scheme), None, None, None, &mut size) };
    let mut buf = vec![0u8; size as usize];
    if unsafe { PowerReadFriendlyName(None, Some(scheme), None, None, Some(buf.as_mut_ptr()), &mut size) }.is_err() {
        return String::new();
    }
    let wide: Vec<u16> = buf.as_chunks::<2>().0.iter().map(|&c| u16::from_le_bytes(c)).take_while(|&c| c != 0).collect();
    String::from_utf16_lossy(&wide)
}

/// Réglages du mode actif et ce que permet la machine.
pub fn read() -> Res<Power> {
    let scheme = active()?;
    let mut caps = SYSTEM_POWER_CAPABILITIES::default();
    if !unsafe { GetPwrCapabilities(&mut caps) } {
        return Err(t("Windows ne donne pas les capacités d'alimentation", "Windows doesn't report the power capabilities", "Windows 未报告电源功能").into());
    }
    let mut values = BTreeMap::new();
    for (id, sub, setting, _) in &SETTINGS {
        let (mut ac, mut dc) = (0u32, 0u32);
        let ok_ac = unsafe { PowerReadACValueIndex(None, Some(&scheme), Some(sub), Some(setting), &mut ac) }.is_ok();
        let ok_dc = unsafe { PowerReadDCValueIndex(None, Some(&scheme), Some(sub), Some(setting), &mut dc) } == 0;
        if ok_ac && ok_dc {
            values.insert(*id, (ac, dc));
        }
    }
    Ok(Power {
        plan: friendly_name(&scheme),
        battery: caps.SystemBatteriesPresent,
        lid: caps.LidPresent,
        button: caps.PowerButtonPresent,
        sleep_button: caps.SleepButtonPresent,
        can_sleep: caps.SystemS1 || caps.SystemS2 || caps.SystemS3 || caps.AoAc,
        can_hibernate: caps.SystemS4 && caps.HiberFilePresent,
        values,
    })
}

/// Réglage connu et valeur admise : un délai quelconque, une action parmi celles de Windows.
fn check(id: &str, value: u32) -> Option<&'static (&'static str, GUID, GUID, Option<u32>)> {
    SETTINGS.iter().find(|s| s.0 == id).filter(|s| s.3.is_none_or(|max| value <= max))
}

/// Écrit un réglage du mode actif, sur secteur ou sur batterie (`dc`), puis réactive le mode
/// pour que Windows l'applique.
pub fn set(id: &str, dc: bool, value: u32) -> Res<()> {
    let (_, sub, setting, _) = check(id, value).ok_or(t("Réglage ou valeur inconnus", "Unknown setting or value", "未知设置或值"))?;
    let scheme = active()?;
    let r = if dc {
        unsafe { PowerWriteDCValueIndex(None, &scheme, Some(sub), Some(setting), value) }
    } else {
        unsafe { PowerWriteACValueIndex(None, &scheme, Some(sub), Some(setting), value) }.0
    };
    if r != 0 {
        return Err(windows::core::Error::from_hresult(windows::core::HRESULT::from_win32(r)).message());
    }
    unsafe { PowerSetActiveScheme(None, Some(&scheme)) }.ok().map_err(|e| e.message())
}

/// Délai lisible : « jamais », « 10 min », « 2 h ».
pub(crate) fn duration(secs: u32) -> String {
    match secs {
        0 => t("jamais", "never", "从不").into(),
        s if s % 3600 == 0 => format!("{}h", s / 3600),
        s if s % 60 == 0 => format!("{}min", s / 60),
        s => format!("{s}s"),
    }
}

/// Entrée du journal : « Mise en veille sur batterie : 15 min ».
pub fn describe(id: &str, dc: bool, value: u32) -> String {
    let name = match id {
        "display" => t("Extinction de l'écran", "Turn off display", "关闭显示器"),
        "sleep" => t("Mise en veille", "Sleep", "睡眠"),
        "hibernate" => t("Veille prolongée", "Hibernate", "休眠"),
        "lid" => t("Fermeture du capot", "Closing the lid", "合上盖子时"),
        "button" => t("Bouton d'alimentation", "Power button", "按下电源按钮时"),
        _ => t("Bouton de mise en veille", "Sleep button", "按下睡眠按钮时"),
    };
    let what = match (id, value) {
        ("display" | "sleep" | "hibernate", v) => duration(v),
        (_, 0) => t("ne rien faire", "do nothing", "不采取任何操作").into(),
        (_, 1) => t("mettre en veille", "sleep", "睡眠").into(),
        (_, 2) => t("mettre en veille prolongée", "hibernate", "休眠").into(),
        (_, 3) => t("arrêter", "shut down", "关机").into(),
        _ => t("éteindre l'écran", "turn off the display", "关闭显示器").into(),
    };
    let place = if dc { t("sur batterie", "on battery", "使用电池") } else { t("sur secteur", "plugged in", "接通电源") };
    tr!("{name} {place}: {what}", "{name} {place}: {what}", "{place}，{name}：{what}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_settings_and_actions_are_written() {
        assert!(check("display", 600).is_some() && check("hibernate", 0).is_some());
        // Le capot n'a pas « éteindre l'écran » ; les boutons, si.
        assert!(check("lid", 3).is_some() && check("lid", 4).is_none());
        assert!(check("button", 4).is_some() && check("button", 5).is_none());
        assert!(check("cpu", 1).is_none());
    }

    #[test]
    fn changes_are_worded_for_the_journal() {
        assert_eq!(describe("sleep", true, 900), tr!("Mise en veille sur batterie: 15min", "Sleep on battery: 15min", "使用电池，睡眠：15min"));
        assert_eq!(describe("display", false, 0), tr!("Extinction de l'écran sur secteur: jamais", "Turn off display plugged in: never", "接通电源，关闭显示器：从不"));
        assert_eq!(describe("hibernate", false, 7200), tr!("Veille prolongée sur secteur: 2h", "Hibernate plugged in: 2h", "接通电源，休眠：2h"));
        assert_eq!(describe("lid", true, 2), tr!("Fermeture du capot sur batterie: mettre en veille prolongée", "Closing the lid on battery: hibernate", "使用电池，合上盖子时：休眠"));
    }
}
