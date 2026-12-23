// Pages de l'interface dans un vrai navigateur : chaque vue de la fenêtre principale, le
// panneau, la confirmation, l'identification et l'économiseur, sur l'aperçu de
// développement (dev/serve.js, faux backend dev/mock.js), en français et en anglais, en
// clair et en sombre. Échoue sur une erreur de console, une violation d'axe-core
// (WCAG 2.1 AA et bonnes pratiques, comme les audits) ou une rangée qui déborde.
//
// Navigateur : Edge, sinon Chrome (MONITORMG_BROWSER pour en imposer un), sans fenêtre,
// piloté par le protocole DevTools avec le WebSocket de Node. Lancer : npm run test:pages
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, fork } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PORT = Number(process.env.MONITORMG_TEST_PORT ?? 4590); // un port par lancement en parallèle
const BASE = `http://127.0.0.1:${PORT}`;
const AXE = readFileSync(path.join(ROOT, "node_modules", "axe-core", "axe.min.js"), "utf8");
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"];
const VIEWS = ["layout", "ddc", "night", "power", "saver", "activity", "settings"];
/** Fenêtre principale : taille minimale et taille par défaut (src/views.rs). */
const SMALL = [900, 620];
const LARGE = [1120, 740];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function browserPath() {
  const pf = process.env.ProgramFiles ?? "C:\\Program Files";
  const pf86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
  return [
    process.env.MONITORMG_BROWSER,
    `${pf86}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${pf}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${pf}\\Google\\Chrome\\Application\\chrome.exe`,
  ].find((p) => p && existsSync(p));
}

/** Client minimal du protocole DevTools : une connexion au navigateur, une session par page. */
class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.next = 0;
    this.pending = new Map();
    this.listeners = new Set();
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      const p = msg.id && this.pending.get(msg.id);
      if (p) {
        this.pending.delete(msg.id);
        msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
      } else for (const f of this.listeners) f(msg);
    };
  }
  send(method, params = {}, sessionId) {
    const id = ++this.next;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
}

let server;
let browser;
let profile;
let cdp;

before(async () => {
  const exe = browserPath();
  assert.ok(exe, "Ni Edge ni Chrome : indiquez un navigateur Chromium avec MONITORMG_BROWSER");
  server = fork(path.join(ROOT, "dev", "serve.js"), [path.join(ROOT, "ui"), String(PORT)], { stdio: "ignore" });
  profile = mkdtempSync(path.join(tmpdir(), "monitormg-pages-"));
  browser = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "about:blank"], { stdio: "ignore" });
  // Le navigateur écrit son port dans le profil dès qu'il écoute.
  const file = path.join(profile, "DevToolsActivePort");
  for (let i = 0; i < 200 && !existsSync(file); i++) await sleep(50);
  const [port, wsPath] = readFileSync(file, "utf8").split("\n");
  const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
  await new Promise((ok, ko) => ((ws.onopen = ok), (ws.onerror = ko)));
  cdp = new Cdp(ws);
  for (let i = 0; i < 100; i++) {
    if (await fetch(BASE).then((r) => r.ok, () => false)) return;
    await sleep(50);
  }
  throw new Error("Aperçu injoignable");
});

after(async () => {
  cdp?.ws.close();
  server?.kill();
  if (browser?.kill()) await new Promise((r) => browser.once("exit", r));
  // Les processus du navigateur tiennent son profil un instant de plus. Un dossier temporaire
  // resté là n'est pas un échec des tests.
  for (let i = 0; i < 20 && existsSync(profile); i++) {
    await sleep(100);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
  }
});

/**
 * Ouvre `url` dans un nouvel onglet aux dimensions et au thème voulus ; `init` s'exécute
 * avant les scripts de la page (valeurs posées d'ordinaire par le backend). Renvoie
 * `run(fn, ...args)`, qui exécute `fn` dans la page, et la liste des erreurs vues.
 */
async function open(url, { size, theme, init = "" }) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const errors = [];
  let loaded;
  const onLoad = new Promise((r) => (loaded = r));
  const listen = (msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === "Page.loadEventFired") loaded();
    if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === "Runtime.consoleAPICalled" && ["error", "warning", "assert"].includes(msg.params.type)) errors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
    // L'icône d'onglet n'existe que dans un navigateur : l'aperçu n'en sert pas.
    const entry = msg.method === "Log.entryAdded" && msg.params.entry;
    if (entry && ["error", "warning"].includes(entry.level) && !entry.url?.endsWith("/favicon.ico")) errors.push(`${entry.text} ${entry.url ?? ""}`);
  };
  cdp.listeners.add(listen);
  await Promise.all([send("Page.enable"), send("Runtime.enable"), send("Log.enable")]);
  await send("Emulation.setDeviceMetricsOverride", { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false });
  // Mouvement réduit : pas de transition en cours quand axe-core mesure les contrastes.
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: AXE });
  if (init) await send("Page.addScriptToEvaluateOnNewDocument", { source: init });
  await send("Page.navigate", { url: `${BASE}${url}` });
  await onLoad;
  const run = async (fn, ...args) => {
    const r = await send("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const close = async () => {
    cdp.listeners.delete(listen);
    await cdp.send("Target.closeTarget", { targetId });
  };
  return { run, errors, close };
}

/**
 * Dans la page : laisse finir les rendus en attente, puis axe-core et les débordements.
 * Une rangée (`.row`) dont un enfant dépasse son bord droit ou celui de la fenêtre, ou un bouton dont le texte
 * sort, est un défaut visible (voir A3-02 dans docs/AUDIT-3.md).
 */
async function inspect(tags, skip = []) {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(() => requestAnimationFrame(r), 30));
  const rules = Object.fromEntries(skip.map((id) => [id, { enabled: false }]));
  const res = await axe.run(document, { runOnly: { type: "tag", values: tags }, rules, resultTypes: ["violations"] });
  const visible = (e) => e.offsetParent !== null || getComputedStyle(e).position === "fixed";
  const where = (e) => (e.id ? `#${e.id}` : "") + (e.className && typeof e.className === "string" ? `.${e.className.trim().split(/\s+/).join(".")}` : "") || e.tagName.toLowerCase();
  const overflow = [];
  for (const row of document.querySelectorAll(".row")) {
    if (!visible(row)) continue;
    // Une rangée peut s'élargir avec son contenu : le bord de la fenêtre borne aussi.
    const right = Math.min(row.getBoundingClientRect().right, document.documentElement.clientWidth);
    for (const kid of row.children) {
      const r = kid.getBoundingClientRect();
      if (r.width && r.right > right + 1) overflow.push(`${where(row)} > ${where(kid)} dépasse de ${Math.round(r.right - right)} px : « ${row.textContent.trim().slice(0, 50)} »`);
    }
  }
  for (const b of document.querySelectorAll("button")) {
    if (visible(b) && b.clientWidth && b.scrollWidth > b.clientWidth + 1 && getComputedStyle(b).textOverflow !== "ellipsis") {
      overflow.push(`bouton « ${b.textContent.trim().slice(0, 40)} » : texte plus large que lui (${b.scrollWidth} > ${b.clientWidth} px)`);
    }
  }
  // En-tête, plan et rangées finissent au même bord droit, que la vue défile ou non.
  const bar = document.querySelector(".view:not([hidden]) > .toolbar");
  if (bar) {
    const edge = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight);
    for (const e of bar.parentElement.querySelectorAll(".stage, .settings, .stack")) {
      const gap = Math.round(e.getBoundingClientRect().right - edge);
      if (visible(e) && gap) overflow.push(`${where(e)} finit à ${gap} px du bord droit de l'en-tête`);
    }
  }
  // Le choix d'une liste tient dans sa largeur (un nom libre finit par « … », voir `selectedcontent`).
  for (const s of document.querySelectorAll("select")) {
    if (visible(s) && (s.scrollWidth > s.clientWidth || s.scrollHeight > s.clientHeight)) overflow.push(`liste ${where(s)} : « ${s.selectedOptions[0]?.textContent} » n'y tient pas`);
  }
  return {
    violations: res.violations.map((v) => `${v.id} (${v.impact}) : ${v.help} ; ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`),
    overflow,
  };
}

/** Une page de la fenêtre principale, vue par vue. */
async function checkMain(t, query, { size = SMALL, theme = "dark", views = VIEWS } = {}) {
  const page = await open(`/?fast=1&${query}`, { size, theme });
  try {
    await page.run(async () => {
      for (let i = 0; i < 100 && !S; i++) await new Promise((r) => setTimeout(r, 20));
      if (!S) throw new Error("état jamais chargé");
    });
    for (const view of views) {
      await t.test(view, async () => {
        await page.run((v) => showView(v), view);
        const r = await page.run(inspect, TAGS);
        assert.deepEqual(r.violations, [], "axe-core");
        assert.deepEqual(r.overflow, [], "débordements");
        // Les groupes repliables cachent leurs rangées à axe-core : la vue repasse, tout ouvert.
        const opened = await page.run(() => {
          const shut = [...document.querySelectorAll(".view:not([hidden]) .fold:not([open])")];
          // Retenus comme ouverts : une vue reconstruite pendant le contrôle les laisse ainsi.
          for (const box of shut) folds[box.id] = box.open = true;
          return shut.length;
        });
        if (!opened) return;
        const o = await page.run(inspect, TAGS);
        assert.equal(await page.run(() => document.querySelectorAll(".view:not([hidden]) .fold:not([open])").length), 0, "groupes restés ouverts");
        assert.deepEqual(o.violations, [], "axe-core, groupes ouverts");
        assert.deepEqual(o.overflow, [], "débordements, groupes ouverts");
      });
    }
    assert.deepEqual(page.errors, [], "erreurs de console");
  } finally {
    await page.close();
  }
}

/**
 * Une autre fenêtre : une seule vue. `ready` : expression vraie une fois la page rendue ;
 * `skip` : règles d'axe-core sans objet pour cette fenêtre.
 */
async function checkPage(url, { size, theme = "dark", init, ready = "true", skip = [] }) {
  const page = await open(url, { size, theme, init });
  try {
    await page.run(async (cond) => {
      for (let i = 0; i < 100 && !eval(cond); i++) await new Promise((r) => setTimeout(r, 20));
    }, ready);
    const r = await page.run(inspect, TAGS, skip);
    assert.deepEqual(r.violations, [], "axe-core");
    assert.deepEqual(r.overflow, [], "débordements");
    assert.deepEqual(page.errors, [], "erreurs de console");
  } finally {
    await page.close();
  }
}

// Fenêtre principale : chaque scénario d'écrans, en fenêtre minimale, dans les deux
// langues et les deux thèmes ; puis la taille par défaut.
for (const s of ["dock", "desk", "clone"])
  for (const lang of ["fr", "en", "zh-CN"])
    for (const theme of ["light", "dark"]) test(`fenêtre ${s}, ${lang}, ${theme}, 900 × 620`, (t) => checkMain(t, `s=${s}&lang=${lang}`, { theme }));
for (const lang of ["fr", "en", "zh-CN"]) test(`fenêtre dock, ${lang}, 1120 × 740`, (t) => checkMain(t, `s=dock&lang=${lang}`, { size: LARGE, theme: "light" }));

// États particuliers, chacun dans les vues qu'il change.
const VARIANTS = [
  ["sans profil", "empty=1", ["layout", "settings"]],
  ["mise à jour prête", "update=2.3.0&step=ready", ["settings"]],
  ["mise à jour en téléchargement, anglais", "update=2.3.0&step=download&lang=en", ["settings"]],
  ["édition portable", "portable=1&update=2.3.0", ["settings"]],
  ["barre des tâches claire", "taskbar=light", ["settings"]],
  ["éclairage nocturne jamais enregistré", "night=none", ["night"]],
  ["aucun économiseur", "saver=off", ["saver"]],
  ["économiseur de Windows imposé par stratégie", "saver=windows&managed=1", ["saver"]],
  ["PC de bureau", "desktop=1", ["power"]],
  // Pire cas réaliste (dev/mock.js, ?s=pire) : cinq écrans, noms et textes à leurs limites.
  ["pire cas", "s=pire", VIEWS],
  ["pire cas, anglais", "s=pire&lang=en", VIEWS],
  ["pire cas, chinois", "s=pire&lang=zh-CN", VIEWS],
  ["sans veille", "nosleep=1&lang=en", ["power"]],
];
for (const [name, query, views] of VARIANTS) test(`fenêtre, ${name}`, (t) => checkMain(t, query, { views }));

// Panneau de la zone de notification (360 px de large, src/views.rs).
for (const s of ["dock", "desk", "clone"])
  for (const lang of ["fr", "en", "zh-CN"])
    for (const theme of ["light", "dark"])
      test(`panneau ${s}, ${lang}, ${theme}`, () => checkPage(`/flyout.html?fast=1&s=${s}&lang=${lang}`, { size: [360, 900], theme, ready: "document.querySelector('#fly:not([hidden])')" }));
for (const lang of ["fr", "en", "zh-CN"]) test(`panneau, pire cas, ${lang}`, () => checkPage(`/flyout.html?fast=1&s=pire&lang=${lang}`, { size: [360, 900], ready: "document.querySelector('#fly:not([hidden])')" }));

// L'identification (une carte, deux secondes) et l'économiseur (une animation, fermée à la
// première touche) ne se parcourent pas : ni repère principal ni titre à y chercher.
const GLANCE = ["landmark-one-main", "page-has-heading-one", "region"];
for (const lang of ["fr", "en", "zh-CN"]) {
  test(`confirmation, ${lang}`, () => checkPage(`/confirm.html?lang=${lang}`, { size: [420, 188] }));
  test(`économiseur plein écran, ${lang}`, () => checkPage(`/saver.html?lang=${lang}`, { size: [1280, 720], skip: GLANCE }));
}
// Identification : un écran, puis deux écrans dupliqués (window.ID, posé par le backend).
const ID_ONE = { nums: [1], at: null, names: ["AORUS FO32U2"], res: "3840 × 2160" };
const ID_TWO = { nums: [1, 2], at: null, names: ["HP 527pq (1)", "HP 527pq (2)"], res: "2560 × 1440" };
for (const [name, id] of [["un écran", ID_ONE], ["écrans dupliqués", ID_TWO]])
  test(`identification, ${name}`, () => checkPage("/identify.html", { size: [300, 220], init: `window.ID = ${JSON.stringify(id)};`, skip: GLANCE }));

// Un groupe ouvert ou fermé d'un clic (ou au clavier, qui clique aussi) le reste quand la vue est
// reconstruite, puis quand la fenêtre se rouvre.
test("un groupe repliable garde son état", async () => {
  const page = await open("/?fast=1&s=dock", { size: SMALL, theme: "dark" });
  try {
    const states = await page.run(async () => {
      for (let i = 0; i < 100 && !S; i++) await new Promise((r) => setTimeout(r, 20));
      showView("ddc");
      const image = () => document.querySelector("#fold-ddc-image");
      const seen = [image().open];
      image().querySelector("summary").click();
      renderDdc();
      seen.push(image().open, JSON.parse(localStorage.getItem("folds"))["fold-ddc-image"]);
      image().querySelector("summary").click();
      renderDdc();
      seen.push(image().open);
      localStorage.removeItem("folds");
      return seen;
    });
    assert.deepEqual(states, [false, true, true, false]);
  } finally {
    await page.close();
  }
});

// L'aperçu d'un économiseur dans un groupe replié ne dessine plus ; il reprend une fois rouvert.
test("Disposition montre tout d'un coup d'œil", async () => {
  // Taille d'ouverture, puis plein écran en 4K à 200 % : douze fréquences visibles, rien à défiler.
  for (const size of [[1120, 740], [1920, 1029]]) {
    const page = await open("/?fast=1&s=dock", { size, theme: "dark" });
    try {
      const seen = await page.run(async () => {
        for (let i = 0; i < 100 && !S; i++) await new Promise((r) => setTimeout(r, 20));
        S.monitors[0].modes.forEach((m) => (m.rates = [240, 200, 165, 120, 119, 100, 60, 59, 50, 30, 29, 25]));
        render();
        const box = document.querySelector("#inspector");
        const view = document.querySelector("#view-layout").getBoundingClientRect();
        const plan = document.querySelector(".stage").getBoundingClientRect();
        const rates = [...box.querySelectorAll(".rates span")].map((e) => e.getBoundingClientRect());
        return { hidden: box.scrollHeight - box.clientHeight, rates: rates.length, lines: new Set(rates.map((r) => r.top)).size, margins: [Math.round(plan.left - view.left), Math.round(view.right - plan.right)] };
      });
      assert.deepEqual(seen, { hidden: 0, rates: 12, lines: 1, margins: [24, 24] }, size.join(" × "));
    } finally {
      await page.close();
    }
  }
});

test("un aperçu caché ne consomme rien", async () => {
  const page = await open("/?fast=1&s=dock", { size: SMALL, theme: "dark" });
  try {
    const drawing = await page.run(async () => {
      const box = document.body.appendChild(document.createElement("div"));
      const canvas = box.appendChild(Object.assign(document.createElement("canvas"), { style: "display: block; width: 200px; height: 100px" }));
      let calls = 0;
      const raf = window.requestAnimationFrame;
      window.requestAnimationFrame = (f) => (calls++, raf.call(window, f));
      const busy = async () => {
        await new Promise((r) => setTimeout(r, 100));
        calls = 0;
        await new Promise((r) => setTimeout(r, 200));
        return calls > 0;
      };
      const stop = runSaver(canvas, "logo", {});
      const seen = [await busy()];
      box.hidden = true;
      seen.push(await busy());
      box.hidden = false;
      seen.push(await busy());
      stop();
      seen.push(await busy());
      window.requestAnimationFrame = raf;
      return seen;
    });
    assert.deepEqual(drawing, [true, false, true, false]);
  } finally {
    await page.close();
  }
});

// Le contrôle lui-même : une rangée trop large et un bouton trop étroit sont bien vus.
test("les débordements sont détectés", async () => {
  const page = await open("/?fast=1&s=desk", { size: SMALL, theme: "dark" });
  try {
    const r = await page.run(async (fn, tags) => {
      showView("settings");
      const row = document.querySelector("#copy-report").closest(".row");
      row.append(Object.assign(document.createElement("span"), { textContent: "x".repeat(400), style: "white-space: nowrap; flex: none" }));
      Object.assign(document.querySelector("#copy-report").style, { width: "20px", whiteSpace: "nowrap" });
      return (0, eval)(`(${fn})`)(tags);
    }, inspect.toString(), TAGS);
    // La rangée élargit aussi ses voisines : seuls comptent ici les deux défauts posés (le
    // texte du bouton commence par son icône, un caractère de la police Segoe).
    assert.ok(r.overflow.some((s) => s.includes("> span dépasse")), r.overflow.join("\n"));
    assert.ok(r.overflow.some((s) => s.startsWith("bouton") && s.includes("Copier »")), r.overflow.join("\n"));
  } finally {
    await page.close();
  }
});
