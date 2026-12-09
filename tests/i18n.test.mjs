// Textes de l'interface : chaque texte français a sa traduction anglaise (ui/i18n.js), une
// seule ; typographie française (espace insécable avant « : », fine avant « ; ! ? % »,
// guillemets « », aucun tiret cadratin). Lancer : npm run test:ui
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";

const UI = new URL("../ui/", import.meta.url);
const read = (f) => readFileSync(new URL(f, UI), "utf8");
// Avec les vues de la fenêtre principale (ui/app/).
const files = (ext) =>
  readdirSync(UI, { recursive: true })
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => f.endsWith(ext) && f !== "axe.min.js");

/** Identiques dans les deux langues : noms propres, sigles, mots communs au français et à l'anglais. */
const SAME = new Set(["MonitorMG", "DDC/CI", "Portrait", "Orientation", "Identification", "Sections", "Projection", "Volume", "Gamma", "Saturation", "Composite 1", "Composite 2"]);

function dictionary() {
  const ctx = vm.createContext({ window: { LANG: "en" }, document: { documentElement: {}, title: "", body: {}, createTreeWalker: () => ({ nextNode: () => null }), querySelectorAll: () => [] }, NodeFilter: {}, navigator: { language: "en-US" } });
  vm.runInContext(read("i18n.js") + "\nthis.EN = EN;", ctx);
  return ctx.EN;
}

/** Textes français de l'interface : clés de t(), noms MCCS de vcp.js, textes des pages HTML. */
function texts() {
  const out = [];
  const STR = String.raw`"((?:[^"\\]|\\.)*)"`;
  const call = new RegExp(String.raw`\bt\(\s*` + STR, "g");
  const ternary = new RegExp(String.raw`\bt\(\s*[^"()]*?\?\s*` + STR + String.raw`\s*:\s*` + STR, "g");
  for (const f of files(".js").filter((f) => f !== "i18n.js")) {
    const src = read(f);
    for (const m of src.matchAll(call)) out.push([f, JSON.parse(`"${m[1]}"`)]);
    for (const m of src.matchAll(ternary)) out.push([f, JSON.parse(`"${m[1]}"`)], [f, JSON.parse(`"${m[2]}"`)]);
  }
  const vctx = vm.createContext({ t: (x) => x, LOCALE: "fr-FR" });
  vm.runInContext(read("vcp.js") + "\nthis.V = VCP; this.VV = VCP_VALUES;", vctx);
  for (const [name] of Object.values(vctx.V)) out.push(["vcp.js", name]);
  // Valeurs : seulement celles qui sont des mots (pas « HDMI 1 », « sRGB », « 6500 K »…).
  for (const values of Object.values(vctx.VV))
    for (const v of Object.values(values)) if (/[a-zé]{3,}/i.test(v) && !/^(VGA|DVI|HDMI|USB|DisplayPort|sRGB|Gamma|Standard)/.test(v)) out.push(["vcp.js", v]);
  for (const f of files(".html")) {
    const html = read(f).replace(/<script[\s\S]*?<\/script>/g, "");
    for (const m of html.matchAll(/>([^<>]+)</g)) {
      const k = m[1].replace(/&nbsp;/g, " ").trim();
      if (k && !/^&#x/.test(k) && /[a-zàâçéèêëîïôûùüÿœ]{2,}/i.test(k)) out.push([f, k]);
    }
    for (const m of html.matchAll(/\b(?:title|aria-label|placeholder)="([^"]+)"/g)) out.push([f, m[1]]);
  }
  return out;
}

test("chaque texte français a sa traduction anglaise", () => {
  const EN = dictionary();
  const missing = [...new Set(texts().filter(([, k]) => !(k in EN) && !SAME.has(k)).map(([f, k]) => `${f} : ${k}`))];
  assert.deepEqual(missing, []);
});

test("une seule traduction par texte", () => {
  // Deux fois la même clé : la seconde écrase la première, sans erreur.
  const keys = [...read("i18n.js").matchAll(/^\s+(?:"((?:[^"\\]|\\.)*)"|([^\s":/]+)):/gm)].map((m) => m[1] ?? m[2]);
  const twice = keys.filter((k, i) => keys.indexOf(k) !== i);
  assert.deepEqual(twice, []);
});

test("simplified Chinese covers interface keys and preserves placeholders", () => {
  const zh = vm.runInNewContext(read("zh-CN.js") + "\nZH_CN");
  const tokens = (s) => [...s.matchAll(/\{\d+\}/g)].map((m) => m[0]).sort();
  for (const k of Object.keys(dictionary())) {
    assert.ok(zh[k], k);
    assert.deepEqual(tokens(zh[k]), tokens(k), k);
  }
});

test("typographie française", () => {
  const bad = [];
  for (const [f, k] of texts()) {
    if (k.includes("—")) bad.push(`${f} : tiret cadratin : ${k}`);
    if (k.includes('"')) bad.push(`${f} : guillemets droits : ${k}`);
    for (const m of k.matchAll(/(.)([:;!?%])/g)) {
      const after = k[m.index + 2] ?? "";
      if (m[2] === ":" && /\d/.test(m[1]) && /\d/.test(after)) continue; // 22:30, 16:9
      if (m[1] !== " " && m[1] !== " ") bad.push(`${f} : espace insécable avant « ${m[2]} » : ${JSON.stringify(k)}`);
    }
  }
  const EN = dictionary();
  for (const [k, v] of Object.entries(EN)) if (String(v).includes("—")) bad.push(`i18n.js : tiret cadratin en anglais : ${k}`);
  assert.deepEqual([...new Set(bad)], []);
});
