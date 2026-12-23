"use strict";
// Fenêtre principale : état, appels au backend, rendu et navigation entre les vues, outils
// partagés, menus, dialogues et notifications, branchements communs et démarrage. Chaque
// vue a son fichier dans ui/app/, chargé avant celui-ci (index.html).

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

const PLUG = ""; // écran avec sa prise : « appliqué au branchement »
const CLOCK = "\uE823"; // horloge : « déclencheurs automatiques »
const GLYPH = { ok: "", warn: "", error: "", progress: "" };

const icon = (glyph) => el("span", { class: "i", "aria-hidden": "true", text: glyph });

let S = null; // état renvoyé par le backend
let ACT = null; // activité récente, de la plus récente à la plus ancienne
let VIEW = "layout";
let sel = null; // clé de l'écran sélectionné
let view = null; // projection monde -> canevas
let drag = null; // glissement en cours
let sliding = false; // curseur de luminosité tenu
let busy = 0;

// ------------------------------------------------------------ données

let refreshTimer;
function refreshSoon(ms = 120) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, ms);
}

async function refresh() {
  if (drag || sliding) return refreshSoon(300);
  try {
    S = await invoke("state");
  } catch (e) {
    stageMessage(t("Impossible de lire les écrans. {0}", e));
    return;
  }
  const root = document.documentElement.style;
  root.setProperty("--accent-d", S.accent[0]);
  root.setProperty("--accent-l", S.accent[1]);
  if (!S.monitors.some((m) => m.key === sel)) {
    sel = (S.monitors.find((m) => m.primary) ?? S.monitors[0])?.key ?? null;
  }
  render();
}

function setBusy(d) {
  busy += d;
  $("#main").setAttribute("aria-busy", String(busy > 0));
  document.body.classList.toggle("busy", busy > 0);
}

/**
 * Appelle le backend, une modification à la fois. Les changements d'affichage sont
 * annoncés par l'événement « activity » ; `ok` sert aux autres commandes.
 */
async function run(cmd, args = {}, ok) {
  if (busy) {
    toast(t("Une modification est déjà en cours."), "warn");
    return undefined;
  }
  setBusy(1);
  const slow = setTimeout(() => progress(true), 600);
  try {
    const r = await invoke(cmd, args);
    const msg = typeof ok === "function" ? ok(r) : ok;
    if (msg) toast(msg);
    return r;
  } catch (e) {
    toast(String(e), "error");
    return undefined;
  } finally {
    clearTimeout(slow);
    progress(false);
    setBusy(-1);
    refreshSoon();
  }
}

// ------------------------------------------------------------ rendu

/** Reconstruit l'interface en gardant le focus clavier sur le même contrôle. */
function render() {
  const f = document.activeElement;
  const back = f?.id
    ? `#${CSS.escape(f.id)}`
    : f?.dataset?.key
      ? `[data-key="${CSS.escape(f.dataset.key)}"]`
      : f?.type === "radio"
        ? `input[name="${CSS.escape(f.name)}"]:checked`
        : null;
  renderProfiles();
  renderCanvas();
  renderInspector();
  renderSettings();
  renderDdc();
  renderNight();
  if (VIEW === "power") loadPower();
  if (VIEW === "saver") loadSaver();
  if (VIEW === "activity") renderActivity();
  for (const r of document.querySelectorAll("#topology input")) r.checked = r.value === S.topology;
  if (back && (document.activeElement === document.body || !document.activeElement)) {
    document.querySelector(back)?.focus({ preventScroll: true });
  }
}

function showView(v) {
  VIEW = v;
  for (const b of document.querySelectorAll(".nav-item")) {
    if (b.dataset.view === v) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  for (const s of ["layout", "ddc", "night", "power", "saver", "activity", "settings"]) $(`#view-${s}`).hidden = s !== v;
  if (v === "power") loadPower();
  if (v === "saver") loadSaver();
  else stopPreview();
  if (v === "activity") {
    $("#activity-dot").hidden = true;
    loadActivity();
  }
  if (v === "ddc" && S) {
    renderDdc();
    loadCaps();
  }
  if (v === "layout" && S) renderCanvas();
}

// ------------------------------------------------------------ outils partagés des vues

/** Éléments séparés par une espace : le nom accessible d'un bouton les retrouve tels
 *  qu'affichés (WCAG 2.5.3), au lieu de les lire collés (« 12AORUS »). */
const spaced = (nodes) => nodes.flatMap((n, i) => (i ? [" ", n] : [n]));

/** Rangée de réglage : libellé, aide facultative, commande à droite (à la ligne si la place manque). */
function row(label, hint, control, wide = false) {
  return el(
    "div",
    { class: "row" + (wide ? " wide" : "") },
    el("div", { class: "row-label" }, el("span", { text: label }), hint && el("small", { text: hint })),
    control,
  );
}

const switchInput = (id, checked, label, onchange) => el("input", { id, type: "checkbox", role: "switch", class: "switch", "aria-label": label, checked, onchange });

/**
 * Groupes repliables ouverts ou fermés par l'utilisateur, par id : les vues sont reconstruites
 * à chaque rafraîchissement et la fenêtre à chaque ouverture, l'état vit donc hors de la page.
 */
let folds = {};
try {
  folds = JSON.parse(localStorage.getItem("folds")) ?? {};
} catch {
  // Stockage indisponible ou illisible : chaque groupe garde son état de départ.
}
document.addEventListener("click", (e) => {
  // Entrée et Espace passent aussi par un clic ; `open` ne change qu'après lui.
  const box = e.target.closest?.(".fold > summary")?.parentElement;
  if (!box) return;
  folds[box.id] = !box.open;
  try {
    localStorage.setItem("folds", JSON.stringify(folds));
  } catch {
    // L'état tient alors jusqu'à la fermeture de la fenêtre.
  }
});
for (const box of document.querySelectorAll(".fold")) box.open = folds[box.id] ?? false;

/** Groupe repliable : un titre, ce qu'il contient en une ligne, puis ses rangées. */
function fold(id, title, hint, content, open = false) {
  return el(
    "details",
    { id: `fold-${id}`, class: "fold", open: folds[`fold-${id}`] ?? open },
    el("summary", { id: `fold-${id}-head`, class: "row" }, el("span", { class: "row-label" }, el("span", { text: title }), hint && el("small", { text: hint })), icon("\uE70D")),
    content,
  );
}

/** Réglages du panneau de la zone de notification (vues DDC/CI, Éclairage nocturne, Paramètres). */
const savePanel = (patch) => run("set_panel", { panel: { ...S.panel, ...patch } });

// ------------------------------------------------------------ menu, dialogues, notifications

function openMenu(anchor, at, items) {
  const menu = $("#menu");
  menu.replaceChildren(
    ...items.map((it) =>
      it === "-"
        ? el("div", { class: "sep", role: "separator" })
        : el(
            "button",
            {
              class: "menu-item" + (it.danger ? " danger" : ""),
              role: it.checked == null ? "menuitem" : "menuitemcheckbox",
              "aria-checked": it.checked == null ? null : String(it.checked),
              disabled: it.disabled,
              onclick: () => {
                menu.hidePopover();
                it.run();
              },
            },
            icon(it.icon),
            el("span", { text: it.label }),
            it.hint && el("kbd", { text: it.hint }),
            it.checked && el("span", { class: "i check", "aria-hidden": "true", text: "" }),
          ),
    ),
  );
  anchor.setAttribute("aria-expanded", "true");
  menu.addEventListener("toggle", (e) => e.newState === "closed" && anchor.setAttribute("aria-expanded", "false"), { once: true });
  menu.showPopover();
  const r = anchor.getBoundingClientRect();
  const x = at ? at.clientX : r.left;
  const y = at ? at.clientY : r.bottom + 4;
  menu.style.left = `${clamp(x, 8, innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = `${y + menu.offsetHeight > innerHeight - 8 ? Math.max(8, (at ? y : r.top - 4) - menu.offsetHeight) : y}px`;
  menu.querySelector(".menu-item:not(:disabled)")?.focus();
}

$("#menu").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  const items = [...$("#menu").querySelectorAll(".menu-item:not(:disabled)")];
  const i = items.indexOf(document.activeElement);
  items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
});

/** Ouvre la boîte de dialogue ; renvoie la valeur du bouton choisi ("" si Échap). */
function openDialog(title, body, actions) {
  const dlg = $("#dlg");
  $("#dlg-title").textContent = title;
  $("#dlg-body").replaceChildren(...body);
  $("#dlg-actions").replaceChildren(
    ...actions.map((a) => el("button", { class: "btn" + (a.primary ? " primary" : ""), value: a.value, text: a.label })),
  );
  dlg.returnValue = "";
  dlg.showModal();
  // Focus sur le titre : rien ne paraît sélectionné à l'ouverture, le clavier part du haut.
  $("#dlg-title").focus();
  return new Promise((resolve) => dlg.addEventListener("close", () => resolve(dlg.returnValue), { once: true }));
}

async function askName(title, value, okLabel, label = t("Nom")) {
  const input = el("input", { id: "dlg-input", class: "input", value, maxlength: "40", autocomplete: "off", spellcheck: "false" });
  const r = openDialog(title, [el("label", { class: "field-label", for: "dlg-input", text: label }), input], [
    { label: okLabel, value: "ok", primary: true },
    { label: CANCEL, value: "cancel" },
  ]);
  input.focus();
  input.select();
  return (await r) === "ok" ? input.value.trim() || null : null;
}

/**
 * Notification. Succès : 5 s ; avertissement : 9 s ; erreur : jusqu'à fermeture.
 * Le survol ou le focus suspend la disparition. Seul le « Annuler » le plus récent reste.
 */
function toast(text, kind = "ok", action = null) {
  const box = $("#toasts");
  const n = el("div", { class: `toast ${kind}`, role: kind === "error" ? "alert" : null }, icon(GLYPH[kind]), el("span", { text }));
  let timer;
  const close = () => {
    clearTimeout(timer);
    n.classList.add("out");
    setTimeout(() => n.remove(), 180);
  };
  if (action) {
    for (const b of box.querySelectorAll(".undo")) b.remove();
    n.append(el("button", { class: "btn undo", text: action.label, onclick: () => (close(), action.run()) }));
  }
  n.append(el("button", { class: "icon-btn", "aria-label": t("Fermer la notification"), onclick: close }, icon("")));
  box.append(n);
  while (box.children.length > 3) box.firstElementChild.remove();
  if (kind === "error") return n;
  const arm = () => (timer = setTimeout(close, kind === "ok" ? 5000 : 9000));
  n.addEventListener("pointerenter", () => clearTimeout(timer));
  n.addEventListener("pointerleave", arm);
  n.addEventListener("focusin", () => clearTimeout(timer));
  n.addEventListener("focusout", arm);
  arm();
  return n;
}

/** Statut « en cours » pour les modifications qui prennent du temps (activer un écran). */
let progressToast = null;
function progress(on) {
  if (on && !progressToast) {
    progressToast = el("div", { class: "toast progress" }, icon(GLYPH.progress), el("span", { text: t("Application en cours…") }));
    $("#toasts").append(progressToast);
  } else if (!on && progressToast) {
    progressToast.remove();
    progressToast = null;
  }
}

// ------------------------------------------------------------ branchements

for (const b of document.querySelectorAll(".nav-item")) b.addEventListener("click", () => showView(b.dataset.view));

document.addEventListener("keydown", (e) => {
  if ($("#dlg").open || e.target.matches("input:not([type=radio]):not([type=checkbox]):not([type=range]), select")) return;
  const ctrl = e.ctrlKey && !e.altKey && !e.shiftKey;
  const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
  if (ctrl && e.code === "KeyS") {
    e.preventDefault();
    saveProfile();
  } else if (ctrl && e.code === "KeyZ") {
    e.preventDefault();
    if (S?.undo) run("undo");
  } else if (ctrl && e.code === "KeyI") {
    e.preventDefault();
    run("identify_cmd");
  } else if (e.key === "F5") {
    e.preventDefault();
    refresh();
  } else if (ctrl && digit && S?.profiles[digit - 1]) {
    e.preventDefault();
    applyProfile(S.profiles[digit - 1]);
  } else if (!e.ctrlKey && !e.altKey && !e.metaKey && digit && S?.monitors[digit - 1]) {
    showView("layout");
    select(S.monitors[digit - 1].key);
  }
});

// Pas de clic droit « navigateur » hors des profils.
document.addEventListener("contextmenu", (e) => e.preventDefault());

new ResizeObserver(() => S && !drag && renderCanvas()).observe($("#stage"));

// Windows 10 n'a pas Mica : fond opaque.
navigator.userAgentData?.getHighEntropyValues(["platformVersion"]).then((v) => {
  if (parseInt(v.platformVersion, 10) < 13) document.documentElement.classList.add("solid");
});

listen("changed", () => refreshSoon());
listen("activity", (e) => onActivity(e.payload));
listen("show-view", (e) => showView(e.payload));
refresh().then(() => window.START_VIEW && showView(window.START_VIEW));
