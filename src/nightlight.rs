//! Éclairage nocturne de Windows (Paramètres > Système > Écran) : MonitorMG change le réglage
//! de Windows lui-même, pas un filtre posé par-dessus. Windows n'offre pas d'API pour lui ; il
//! le range dans deux valeurs binaires du registre (CloudStore), l'état (allumé ou non) et les
//! réglages (intensité, planification), qu'il surveille et applique dès qu'elles changent.
//!
//! Format : une enveloppe (horodatage en secondes Unix, à faire avancer à chaque écriture,
//! sinon Windows rétablit l'ancienne valeur) autour d'une structure Bond compacte, des champs
//! numérotés dans l'ordre croissant, valeurs par défaut omises. On ne réécrit que les champs
//! voulus ; les autres restent octet pour octet. Format relevé sur la machine de développement
//! (Windows 25H2) et documenté par le crate sem-reg (Enyium, MIT ou Apache 2.0), dont le code
//! n'est pas repris : quelques fonctions suffisent, sans nouvelle dépendance.

use crate::display::{lock, Res};
use crate::store::t;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::System::Registry::*;

const ROOT: &str = r"Software\Microsoft\Windows\CurrentVersion\CloudStore\Store\DefaultAccount\Current\";
const STATE: &str = r"default$windows.data.bluelightreduction.bluelightreductionstate\windows.data.bluelightreduction.bluelightreductionstate";
const SETTINGS: &str = r"default$windows.data.bluelightreduction.settings\windows.data.bluelightreduction.settings";
const MAGIC: [u8; 4] = [0x43, 0x42, 0x01, 0x00];

/// Couleurs les plus chaudes et les plus froides de Windows : intensité 100 % et 0 %.
const WARMEST: u32 = 1200;
const COOLEST: u32 = 6500;
/// Température que Windows applique quand les réglages n'en donnent pas (intensité 47 %).
const DEFAULT_KELVIN: u32 = 4000;

// Types Bond.
const BOOL: u8 = 2;
const UINT64: u8 = 6;
const STRUCT: u8 = 10;
const LIST: u8 = 11;
const INT8: u8 = 14;
const INT16: u8 = 15;
const INT32: u8 = 16;

// Champs de l'état.
/// Présent : allumé.
const ON: u16 = 0;
/// Présent : changé à la main ; absent : par la planification.
const MANUAL: u16 = 10;
/// Heure du changement (FILETIME).
const CHANGED: u16 = 20;

// Champs des réglages.
/// Vrai : planification activée.
const SCHEDULED: u16 = 0;
/// Présent (faux) : heures définies ; absent : du coucher au lever du soleil.
const HOURS: u16 = 10;
const START: u16 = 20;
const END: u16 = 30;
/// Température de couleur, en kelvins.
const KELVIN: u16 = 40;

/// Éclairage nocturne tel que Windows l'a enregistré.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Night {
    pub on: bool,
    /// Intensité en % : 0 pour 6500 K, 100 pour 1200 K, comme le curseur de Windows.
    pub strength: u32,
    pub schedule: bool,
    /// Planifié du coucher au lever du soleil ; sinon de `start` à `end`.
    pub sun: bool,
    /// Heures de la planification, en minutes depuis minuit.
    pub start: u32,
    pub end: u32,
    /// Localisation autorisée : sans elle, Windows applique les heures définies, même
    /// réglé du coucher au lever du soleil.
    pub located: bool,
}

/// Un champ Bond : numéro, type et valeur telle qu'écrite.
#[derive(Clone, Debug, PartialEq)]
struct Field {
    id: u16,
    ty: u8,
    raw: Vec<u8>,
}

impl Field {
    fn new(id: u16, ty: u8, raw: Vec<u8>) -> Self {
        Self { id, ty, raw }
    }
}

/// Entier non signé en VLQ : 7 bits par octet, poids faibles d'abord.
fn vlq(b: &[u8], i: &mut usize) -> Option<u64> {
    let mut v = 0u64;
    for shift in (0..64).step_by(7) {
        let x = *b.get(*i)?;
        *i += 1;
        v |= u64::from(x & 0x7F) << shift;
        if x & 0x80 == 0 {
            return Some(v);
        }
    }
    None
}

fn vlq_bytes(mut v: u64) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let x = (v & 0x7F) as u8;
        v >>= 7;
        if v == 0 {
            out.push(x);
            return out;
        }
        out.push(x | 0x80);
    }
}

/// En-tête d'une liste : type des éléments et nombre, ce dernier logé dans l'octet de type
/// s'il est petit (Bond v2), sinon écrit à la suite (v1, la forme de Windows).
fn list_head(b: &[u8], i: &mut usize) -> Option<(u8, u64)> {
    let h = *b.get(*i)?;
    *i += 1;
    match h >> 5 {
        0 => Some((h & 0x1F, vlq(b, i)?)),
        n => Some((h & 0x1F, u64::from(n) - 1)),
    }
}

/// Saute la valeur d'un champ de type `ty` ; `None` si elle déborde ou si le type est inconnu.
fn skip(b: &[u8], i: &mut usize, ty: u8) -> Option<()> {
    match ty {
        BOOL | 3 | INT8 => *i += 1,
        4 | 5 | UINT64 | INT16 | INT32 | 17 => {
            vlq(b, i)?;
        }
        7 => *i += 4,
        8 => *i += 8,
        9 => *i += usize::try_from(vlq(b, i)?).ok()?,
        18 => *i += usize::try_from(vlq(b, i)?).ok()?.checked_mul(2)?,
        STRUCT => {
            fields(b, i)?;
        }
        LIST | 12 => {
            let (t, n) = list_head(b, i)?;
            for _ in 0..n {
                skip(b, i, t)?;
            }
        }
        13 => {
            let (k, v) = (*b.get(*i)? & 0x1F, *b.get(*i + 1)? & 0x1F);
            *i += 2;
            for _ in 0..vlq(b, i)? {
                skip(b, i, k)?;
                skip(b, i, v)?;
            }
        }
        _ => return None,
    }
    (*i <= b.len()).then_some(())
}

/// Champs d'une structure, jusqu'à sa fin (octet 0) ; `i` pointe ensuite après elle.
fn fields(b: &[u8], i: &mut usize) -> Option<Vec<Field>> {
    let mut out = Vec::new();
    loop {
        let h = *b.get(*i)?;
        *i += 1;
        let ty = h & 0x1F;
        if ty == 0 {
            return Some(out);
        }
        let id = match h >> 5 {
            6 => {
                *i += 1;
                u16::from(*b.get(*i - 1)?)
            }
            7 => {
                *i += 2;
                u16::from_le_bytes([*b.get(*i - 2)?, *b.get(*i - 1)?])
            }
            n => u16::from(n),
        };
        let start = *i;
        skip(b, i, ty)?;
        out.push(Field::new(id, ty, b[start..*i].to_vec()));
    }
}

/// Structure écrite : en-tête de chaque champ, sa valeur, puis la fin.
fn encode(fs: &[Field]) -> Vec<u8> {
    let mut out = Vec::new();
    for f in fs {
        match f.id {
            0..=5 => out.push((f.id as u8) << 5 | f.ty),
            6..=0xFF => out.extend([0xC0 | f.ty, f.id as u8]),
            _ => {
                out.push(0xE0 | f.ty);
                out.extend(f.id.to_le_bytes());
            }
        }
        out.extend(&f.raw);
    }
    out.push(0);
    out
}

fn find(fs: &[Field], id: u16, ty: u8) -> Option<&Field> {
    fs.iter().find(|f| f.id == id && f.ty == ty)
}

/// Remplace le champ de même numéro, ou l'insère à sa place : Bond veut l'ordre croissant.
fn put(fs: &mut Vec<Field>, f: Field) {
    fs.retain(|x| x.id != f.id);
    let at = fs.iter().position(|x| x.id > f.id).unwrap_or(fs.len());
    fs.insert(at, f);
}

/// Champ présent ou absent : Windows omet les valeurs par défaut.
fn keep(fs: &mut Vec<Field>, f: Field, present: bool) {
    if present {
        put(fs, f);
    } else {
        fs.retain(|x| x.id != f.id);
    }
}

/// Valeur du CloudStore : l'enveloppe et ses deux niveaux, gardés pour être réécrits tels quels
/// autour de l'horodatage et du contenu.
#[derive(Debug)]
struct Blob {
    outer: Vec<Field>,
    wrap: Vec<Field>,
    inner: Vec<Field>,
    stamp: u64,
    body: Vec<Field>,
}

impl Blob {
    /// `43 42 01 00`, puis { 0 : … ; 1 : { 0 : horodatage ; 1 : { 1 : octets du contenu } } },
    /// le contenu étant lui-même `43 42 01 00` suivi d'une structure. Rien ne doit rester après.
    fn parse(b: &[u8]) -> Option<Self> {
        let mut i = MAGIC.len();
        (b.get(..i)? == MAGIC).then_some(())?;
        let outer = fields(b, &mut i)?;
        (i == b.len()).then_some(())?;
        let wrap = fields(&find(&outer, 1, STRUCT)?.raw, &mut 0)?;
        let stamp = vlq(&find(&wrap, 0, UINT64)?.raw, &mut 0)?;
        let inner = fields(&find(&wrap, 1, STRUCT)?.raw, &mut 0)?;
        let list = &find(&inner, 1, LIST)?.raw;
        let mut j = 0;
        let (ty, n) = list_head(list, &mut j)?;
        let content = &list[j..];
        (ty == INT8 && content.len() as u64 == n && content.get(..MAGIC.len())? == MAGIC).then_some(())?;
        let mut k = MAGIC.len();
        let body = fields(content, &mut k)?;
        (k == content.len()).then_some(())?;
        Some(Self { outer, wrap, inner, stamp, body })
    }

    fn bytes(&self) -> Vec<u8> {
        let mut content = MAGIC.to_vec();
        content.extend(encode(&self.body));
        let mut list = vec![INT8];
        list.extend(vlq_bytes(content.len() as u64));
        list.extend(content);
        let (mut inner, mut wrap, mut outer) = (self.inner.clone(), self.wrap.clone(), self.outer.clone());
        put(&mut inner, Field::new(1, LIST, list));
        put(&mut wrap, Field::new(0, UINT64, vlq_bytes(self.stamp)));
        put(&mut wrap, Field::new(1, STRUCT, encode(&inner)));
        put(&mut outer, Field::new(1, STRUCT, encode(&wrap)));
        let mut out = MAGIC.to_vec();
        out.extend(encode(&outer));
        out
    }
}

/// Heure d'une planification : { 0 : heure ; 1 : minute }, absentes à zéro.
fn clock(min: u32) -> Vec<u8> {
    let (h, m) = ((min / 60 % 24) as u8, (min % 60) as u8);
    let fs: Vec<Field> = [(0, h), (1, m)].into_iter().filter(|x| x.1 != 0).map(|(id, v)| Field::new(id, INT8, vec![v])).collect();
    encode(&fs)
}

fn minutes(f: Option<&Field>) -> u32 {
    let Some(fs) = f.and_then(|f| fields(&f.raw, &mut 0)) else { return 0 };
    let part = |id| find(&fs, id, INT8).and_then(|f| f.raw.first()).map_or(0, |&v| u32::from(v));
    part(0).min(23) * 60 + part(1).min(59)
}

/// Kelvins d'une intensité : 0 % donne 6500 K, 100 % donne 1200 K.
fn kelvin(strength: u32) -> u32 {
    (COOLEST * 100 - strength.min(100) * (COOLEST - WARMEST) + 50) / 100
}

/// Intensité (en %) d'une température.
fn strength(kelvin: u32) -> u32 {
    ((COOLEST - kelvin.clamp(WARMEST, COOLEST)) * 100 + (COOLEST - WARMEST) / 2) / (COOLEST - WARMEST)
}

impl Night {
    fn from(state: &[Field], settings: &[Field], located: bool) -> Self {
        // Entier signé en zigzag : 2n pour n positif.
        let k = find(settings, KELVIN, INT16).and_then(|f| vlq(&f.raw, &mut 0)).map_or(DEFAULT_KELVIN, |z| (z >> 1) as u32);
        Self {
            on: find(state, ON, INT32).is_some(),
            strength: strength(k),
            schedule: find(settings, SCHEDULED, BOOL).is_some_and(|f| f.raw == [1]),
            sun: find(settings, HOURS, BOOL).is_none_or(|f| f.raw != [0]),
            start: minutes(find(settings, START, STRUCT)),
            end: minutes(find(settings, END, STRUCT)),
            located,
        }
    }
}

/// Valeur « Data » d'une des deux clés, telle quelle.
fn read_value(sub: &str) -> Option<Vec<u8>> {
    let key = HSTRING::from(format!("{ROOT}{sub}"));
    let mut size = 0u32;
    unsafe { RegGetValueW(HKEY_CURRENT_USER, &key, w!("Data"), RRF_RT_REG_BINARY, None, None, Some(&mut size)) }.ok().ok()?;
    let mut buf = vec![0u8; size as usize];
    unsafe { RegGetValueW(HKEY_CURRENT_USER, &key, w!("Data"), RRF_RT_REG_BINARY, None, Some(buf.as_mut_ptr().cast()), Some(&mut size)) }.ok().ok()?;
    buf.truncate(size as usize);
    Some(buf)
}

/// Localisation autorisée par l'utilisateur (Confidentialité > Localisation).
fn located() -> bool {
    let key = w!(r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\location");
    let mut v = [0u16; 16];
    let mut size = std::mem::size_of_val(&v) as u32;
    let ok = unsafe { RegGetValueW(HKEY_CURRENT_USER, key, w!("Value"), RRF_RT_REG_SZ, None, Some(v.as_mut_ptr().cast()), Some(&mut size)) }.is_ok();
    ok && String::from_utf16_lossy(&v).trim_end_matches('\0') == "Allow"
}

/// Éclairage nocturne enregistré ; `None` si Windows n'en a jamais enregistré (jamais ouvert
/// dans les paramètres) ou sous une forme inconnue.
pub fn read() -> Option<Night> {
    let state = Blob::parse(&read_value(STATE)?)?;
    let settings = Blob::parse(&read_value(SETTINGS)?)?;
    Some(Night::from(&state.body, &settings.body, located()))
}

/// Une écriture à la fois : lire, modifier, écrire.
static WRITE: Mutex<()> = Mutex::new(());

fn unknown() -> String {
    t(
        "Réglage d'éclairage nocturne introuvable ou inconnu. Ouvrez-le une fois dans les paramètres de Windows",
        "Night light setting missing or unknown. Open it once in Windows Settings", "夜间模式设置缺失或无法识别。请先在 Windows 设置中打开一次",
    )
    .into()
}

/// Modifie le contenu d'une valeur, fait avancer son horodatage et l'écrit : Windows l'applique.
fn edit(sub: &str, f: impl FnOnce(&mut Vec<Field>)) -> Res<()> {
    let _one = lock(&WRITE);
    let mut b = read_value(sub).and_then(|v| Blob::parse(&v)).ok_or_else(unknown)?;
    f(&mut b.body);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    b.stamp = now.max(b.stamp + 1);
    let data = b.bytes();
    let key = HSTRING::from(format!("{ROOT}{sub}"));
    unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, &key, w!("Data"), REG_BINARY.0, Some(data.as_ptr().cast()), data.len() as u32) }
        .ok()
        .map_err(|e| e.message())
}

/// Heure actuelle en FILETIME (centaines de nanosecondes depuis 1601).
fn filetime() -> u64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    (since.as_nanos() / 100) as u64 + 116_444_736_000_000_000
}

/// Allume ou éteint l'éclairage nocturne, comme le bouton des paramètres de Windows : un
/// changement manuel, que la planification remplacera à sa prochaine heure.
pub fn set_on(on: bool) -> Res<()> {
    edit(STATE, |body| {
        keep(body, Field::new(ON, INT32, vec![0]), on);
        put(body, Field::new(MANUAL, INT32, vec![2]));
        put(body, Field::new(CHANGED, UINT64, vlq_bytes(filetime())));
    })
}

/// Règle l'intensité (en %).
pub fn set_strength(pct: u32) -> Res<()> {
    edit(SETTINGS, |body| put(body, Field::new(KELVIN, INT16, vlq_bytes(u64::from(kelvin(pct)) * 2))))
}

/// Règle la planification : du coucher au lever du soleil (`sun`) ou de `start` à `end`
/// (minutes depuis minuit).
pub fn set_schedule(on: bool, sun: bool, start: u32, end: u32) -> Res<()> {
    edit(SETTINGS, |body| {
        keep(body, Field::new(SCHEDULED, BOOL, vec![1]), on);
        keep(body, Field::new(HOURS, BOOL, vec![0]), !sun);
        put(body, Field::new(START, STRUCT, clock(start)));
        put(body, Field::new(END, STRUCT, clock(end)));
    })
}

/// Appelle `f` à chaque changement de l'état ou des réglages, qu'il vienne de Windows, de sa
/// planification ou de MonitorMG. Rien si l'éclairage nocturne n'a jamais été enregistré.
pub fn watch(f: impl Fn() + Send + Clone + 'static) {
    for sub in [STATE, SETTINGS] {
        let f = f.clone();
        std::thread::spawn(move || {
            let path = HSTRING::from(format!("{ROOT}{sub}"));
            loop {
                let mut key = HKEY::default();
                if unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(path.as_ptr()), None, KEY_NOTIFY, &mut key) }.is_err() {
                    return;
                }
                // Attente bloquante, jusqu'au prochain changement d'une valeur de la clé.
                while unsafe { RegNotifyChangeKeyValue(key, false, REG_NOTIFY_CHANGE_LAST_SET, None, false) }.is_ok() {
                    f();
                }
                // Clé supprimée puis recréée (réinitialisation) : on la rouvre.
                let _ = unsafe { RegCloseKey(key) };
                std::thread::sleep(Duration::from_secs(5));
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(s: &str) -> Vec<u8> {
        s.split_whitespace().map(|b| u8::from_str_radix(b, 16).unwrap()).collect()
    }

    // Relevés sur la machine de développement : allumé à la main, intensité 80 %, planification
    // coupée, heures 21:00 à 07:00.
    const STATE_ON: &str = "43 42 01 00 0A 02 01 00 2A 06 A2 B6 B0 D8 06 2A 2B 0E 15 43 42 01 00 10 00 D0 0A 02 C6 14 B3 DD D7 F6 D8 FF DF EE 01 00 00 00 00";
    const SETTINGS_80: &str = "43 42 01 00 0A 02 01 00 2A 06 B0 C1 B0 D8 06 2A 2B 0E 19 43 42 01 00 CA 14 0E 15 00 CA 1E 0E 07 00 CF 28 A8 23 CA 32 00 CA 3C 00 00 00 00 00";
    // Exemple de sem-reg : éteint par la planification.
    const STATE_OFF: &str = "43 42 01 00 0a 02 01 00 2a 06 ae 81 d2 a9 06 2a 2b 0e 10 43 42 01 00 c6 14 e6 fd 92 d6 a9 91 81 ed 01 00 00 00 00";

    #[test]
    fn windows_values_are_read_and_rewritten_byte_for_byte() {
        for v in [STATE_ON, SETTINGS_80, STATE_OFF] {
            let b = Blob::parse(&hex(v)).expect(v);
            assert_eq!(b.bytes(), hex(v));
        }
        let state = Blob::parse(&hex(STATE_ON)).unwrap();
        let settings = Blob::parse(&hex(SETTINGS_80)).unwrap();
        assert_eq!(state.stamp, 1_795_955_490);
        let n = Night::from(&state.body, &settings.body, false);
        assert_eq!(n, Night { on: true, strength: 80, schedule: false, sun: true, start: 21 * 60, end: 7 * 60, located: false });
        assert!(!Night::from(&Blob::parse(&hex(STATE_OFF)).unwrap().body, &[], false).on);
        // Pas de température : celle de Windows par défaut.
        assert_eq!(Night::from(&[], &[], false).strength, 47);
    }

    #[test]
    fn turning_off_drops_the_flag_and_marks_a_manual_change() {
        let mut b = Blob::parse(&hex(STATE_ON)).unwrap();
        keep(&mut b.body, Field::new(ON, INT32, vec![0]), false);
        put(&mut b.body, Field::new(MANUAL, INT32, vec![2]));
        let out = b.bytes();
        // Deux octets de moins (« 10 00 »), longueur du contenu comprise.
        assert_eq!(out.len(), hex(STATE_ON).len() - 2);
        assert_eq!(out[18], 0x13);
        let back = Blob::parse(&out).unwrap();
        assert!(find(&back.body, ON, INT32).is_none() && find(&back.body, MANUAL, INT32).is_some());
    }

    #[test]
    fn schedule_and_strength_are_written_as_windows_does() {
        let mut b = Blob::parse(&hex(SETTINGS_80)).unwrap();
        keep(&mut b.body, Field::new(SCHEDULED, BOOL, vec![1]), true);
        keep(&mut b.body, Field::new(HOURS, BOOL, vec![0]), true);
        put(&mut b.body, Field::new(START, STRUCT, clock(21 * 60 + 30)));
        put(&mut b.body, Field::new(END, STRUCT, clock(6 * 60)));
        put(&mut b.body, Field::new(KELVIN, INT16, vlq_bytes(u64::from(kelvin(70)) * 2)));
        let content = encode(&b.body);
        assert_eq!(content, hex("02 01 C2 0A 00 CA 14 0E 15 2E 1E 00 CA 1E 0E 06 00 CF 28 CC 2B CA 32 00 CA 3C 00 00"));
        let n = Night::from(&[], &Blob::parse(&b.bytes()).unwrap().body, true);
        assert_eq!((n.schedule, n.sun, n.start, n.end, n.strength), (true, false, 21 * 60 + 30, 6 * 60, 70));
        // Minuit : aucun champ.
        assert_eq!(clock(0), vec![0]);
    }

    #[test]
    fn strength_follows_the_windows_slider() {
        assert_eq!((kelvin(0), kelvin(100), kelvin(80)), (6500, 1200, 2260));
        assert_eq!((strength(6500), strength(1200), strength(2260), strength(9000)), (0, 100, 80, 0));
        for pct in 0..=100 {
            assert_eq!(strength(kelvin(pct)), pct);
        }
    }

    #[test]
    fn damaged_values_are_refused() {
        let good = hex(SETTINGS_80);
        assert!(Blob::parse(&good[..good.len() - 1]).is_none());
        let mut longer = good.clone();
        longer.push(0);
        assert!(Blob::parse(&longer).is_none());
        let mut wrong_len = good;
        wrong_len[18] = 0x7F;
        assert!(Blob::parse(&wrong_len).is_none());
    }
}
