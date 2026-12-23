// Fonctions pures de l'interface, chargées comme dans la page (scripts classiques).
// Lancer : npm run test:ui
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function page(lang = "fr") {
  // Le strict nécessaire du DOM pour que i18n.js parcoure une page vide.
  const document = { documentElement: {}, title: "", body: {}, createTreeWalker: () => ({ nextNode: () => null }), querySelectorAll: () => [] };
  const ctx = vm.createContext({ window: { LANG: lang }, document, NodeFilter: { SHOW_TEXT: 4 }, navigator: { language: "fr-FR" }, console });
  for (const f of ["zh-CN.js", "i18n.js", "common.js", "vcp.js", "report.js"]) vm.runInContext(readFileSync(new URL(`../ui/${f}`, import.meta.url), "utf8"), ctx, { filename: f });
  return (expr) => vm.runInContext(expr, ctx);
}

test("une tuile lâchée près d'un écran s'aimante contre son bord, sans chevauchement", () => {
  const ui = page();
  const snap = ui("snap");
  const main = { x: 0, y: 0, w: 3840, h: 2160 };
  // Lâchée un peu à droite et un peu plus bas que le haut de l'écran principal.
  const to = snap({ x: 3900, y: 60, w: 1920, h: 1080 }, [main]);
  assert.deepEqual({ x: to.x, y: to.y }, { x: 3840, y: 0 });
  // Lâchée par-dessus : ressort sur le bord le plus proche.
  const out = snap({ x: 1000, y: 1500, w: 1920, h: 1080 }, [main]);
  assert.ok(!ui("overlaps")({ ...out, w: 1920, h: 1080 }, main));
});

test("grille de noms : autant de colonnes que le plus long le permet, de deux à quatre", () => {
  const columns = page()("nameColumns");
  assert.equal(columns(["Aorus", "DS", "BenQ", "HP-DS", "DS (Mirror)", "HP (Centre)", "HP DS", "HP (Droit)"], 302), 3);
  assert.equal(columns(["VGA 1", "DVI 1", "DisplayPort 1", "HDMI 1"], 270), 2);
  assert.equal(columns(["1", "2", "3", "4", "5"], 302), 4);
  assert.equal(columns(["Présentation dans la grande salle"], 302), 2);
  // Un caractère chinois occupe la place de deux lettres.
  assert.equal(columns(["Bureaux", "Ici", "Là"], 302), 3);
  assert.equal(columns(["会议室演示配置", "家", "办"], 302), 2);
});

test("envoi au fil du glissement : une requête à la fois, la dernière valeur gagne", async () => {
  const latest = page()("latest");
  const sent = [];
  let release;
  const send = latest(
    (v) => {
      sent.push(v);
      return new Promise((r) => (release = r));
    },
    () => {},
  );
  send(10);
  send(20);
  send(30);
  send(40);
  release();
  await new Promise((r) => setTimeout(r, 0));
  release();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(sent, [10, 40]);
});

test("noms des valeurs DDC/CI", () => {
  const ui = page();
  const name = ui("vcpValueName");
  assert.equal(name(0x72, 0x78), "2,2");
  assert.equal(name(0x60, 0x11), "HDMI 1");
  assert.equal(name(0x60, 0x99), "0x99");
  assert.equal(ui("vcpName")(0xf0), "Réglage du fabricant 0xF0");
  assert.equal(page("en")("vcpName")(0x12), "Contrast");
});

test("traductions : texte français par défaut, arguments remplacés", () => {
  assert.equal(page("en")('t("Luminosité de {0}", "BenQ")'), "BenQ brightness");
  assert.equal(page("zh-CN")('t("Luminosité de {0}", "BenQ")'), "BenQ 的亮度");
  assert.equal(page("zh-CN")("CANCEL"), "取消");
  assert.equal(page("fr")('t("Luminosité de {0}", "BenQ")'), "Luminosité de BenQ");
});

test("rapport de diagnostic : écrans, voie de la luminosité, journal, sans numéro de série", () => {
  const view = {
    version: "2.4.0",
    portable: true,
    monitors: [
      { key: "a", name: "AORUS FO32U2", connector: "DisplayPort", active: true, primary: true, w: 3840, h: 2160, hz: 200, rotation: 0, scale: { current: 200 }, hdr: true, brightness: 60, soft: false, internal: false },
      { key: "b", name: "BenQ EW3270U", connector: "DisplayPort", active: false, primary: false },
      { key: "c", name: "HP E24", connector: "HDMI", active: true, w: 1920, h: 1080, hz: 60, rotation: 90, brightness: 40, soft: true, internal: false },
    ],
    screens: { a: { caps: { 16: [], 18: [] }, blocked: false, vcp: null }, c: { blocked: true } },
    auto_vcp: { a: 0x10 },
    profiles: [{ auto: true, triggers: { at: null, power: null, exe: "" } }, { auto: false, triggers: { at: 450, power: null, exe: "" } }],
    schedule: { on: false },
    updates: true,
    night: { on: true, strength: 47 },
  };
  const facts = { windows: "Windows 25H2 (26200)", adapters: ["AMD Radeon 780M Graphics"], models: { a: "GBT3214" } };
  const at = new Date(2026, 11, 5, 9, 5).getTime();
  const entries = [{ at, level: "error", source: "Panneau", text: "BenQ : pas de réponse" }, { at: at - 60000, level: "info", source: "Système", text: "Démarré" }];
  const fr = page("fr")("diagnosticReport")(view, facts, entries);
  assert.match(fr, /^MonitorMG 2\.4\.0, édition portable\n/);
  assert.match(fr, /1\. AORUS FO32U2 \(GBT3214\), DisplayPort, principal : 3840 × 2160, 200 Hz, échelle 200 %, HDR activé, luminosité 60 % par DDC\/CI \(code 0x10, 2 codes annoncés\)/);
  assert.match(fr, /2\. BenQ EW3270U, DisplayPort : désactivé/);
  assert.match(fr, /3\. HP E24, HDMI : 1920 × 1080, 60 Hz, rotation 90°, luminosité logicielle 40 % \(DDC\/CI bloqué\)/);
  assert.match(fr, /Profils : 2 \(automatiques : 1, avec déclencheurs : 1\)/);
  // Journal dans l'ordre chronologique, à l'heure locale.
  assert.match(fr, /2026-12-05 09:04 · Info · Système · Démarré\n2026-12-05 09:05 · Échec · Panneau · BenQ : pas de réponse$/);
  const en = page("en")("diagnosticReport")(view, facts, []);
  assert.match(en, /English interface/);
  assert.match(en, /1\. AORUS FO32U2 \(GBT3214\), DisplayPort, main: 3840 × 2160, 200 Hz, scale 200%/);
  assert.match(en, /HDR on, brightness 60% via DDC\/CI/);
  assert.match(en, /Log empty$/);
});

test("heures des étapes : minutes depuis minuit <-> HH:MM", () => {
  const ui = page();
  assert.equal(ui("clock")(7 * 60 + 5), "07:05");
  assert.equal(ui("clock")(0), "00:00");
  assert.equal(ui("minutes")("22:30"), 22 * 60 + 30);
  assert.equal(ui("minutes")("7:05"), 7 * 60 + 5);
  for (const bad of ["", "24:00", "12:60", "midi", null]) assert.equal(ui("minutes")(bad), null);
});
