"use strict";
// Vue DDC/CI : préférences de chaque écran, commandes qu'il annonce, réglages affichés dans le panneau.
// Chargé avant app.js (index.html) : l'état (S), run(), toast() et les outils partagés
// viennent de app.js et ne servent qu'une fois tout chargé.

// ------------------------------------------------------------ DDC/CI

const CAPS = {}; // clé d'écran -> "loading" ou message d'erreur de la lecture des capacités
let capsRunning = false;

// Un écran dupliqué a ses propres réglages DDC/CI : seule l'image est commune.
const ddcCapable = (m) => m.active && !m.internal;
const hasCaps = (sc) => !!sc && Object.keys(sc.caps ?? {}).length > 0;
const safeId = (key) => key.replace(/[^\w-]/g, "");
let ddcStale = false; // vue à reconstruire une fois la saisie terminée
let screenSaves = Promise.resolve();

/**
 * Préférences d'un écran : enregistrées une à la fois, chacune calculée à partir du
 * dernier état enregistré (renvoyé par le backend), jamais d'un affichage périmé.
 * `change(s)` renvoie les champs à modifier.
 */
function saveScreen(key, change) {
  screenSaves = screenSaves.then(async () => {
    const cur = S.screens[key];
    try {
      S.screens[key] = await invoke("set_screen", { key, screen: { ...cur, ...change(cur) } });
    } catch (e) {
      toast(String(e), "error");
    }
    refreshSoon();
  });
}

/** Lit les commandes annoncées par chaque écran externe (1 à 3 s chacun), une seule fois. */
async function loadCaps(force = false) {
  if (capsRunning) return;
  capsRunning = true;
  for (const m of S.monitors.filter(ddcCapable)) {
    const sc = S.screens[m.key];
    if (sc?.blocked || (!force && (hasCaps(sc) || CAPS[m.key]))) continue;
    CAPS[m.key] = "loading";
    renderDdc();
    try {
      await invoke("ddc_caps", { key: m.key, force });
      delete CAPS[m.key];
    } catch (e) {
      CAPS[m.key] = String(e);
    }
  }
  capsRunning = false;
  refresh();
}

function renderDdc() {
  if (VIEW !== "ddc" || !S) return;
  // Pas de reconstruction sous un champ en cours de saisie : elle effacerait le texte.
  const f = document.activeElement;
  if (f?.closest("#ddc-screens") && f.matches("input:not([type=checkbox]), select")) {
    ddcStale = true;
    return;
  }
  ddcStale = false;
  $("#off-mode").value = S.panel.off;
  $("#power-signal").value = String(S.panel.power);
  // Un écran à la fois : celui choisi ici ou dans Disposition (sel, partagé).
  const mons = numbered().filter((m) => m.active);
  const cur = mons.find((m) => m.key === sel) ?? mons[0];
  const pick = $("#ddc-pick");
  const focused = pick.contains(document.activeElement);
  pick.hidden = mons.length < 2;
  pick.replaceChildren(
    ...mons.map((m) =>
      el("label", {}, el("input", { type: "radio", name: "ddc-screen", checked: m === cur, onchange: () => (select(m.key), renderDdc()) }), el("span", {}, el("b", { text: m.n }), m.name)),
    ),
  );
  // Les flèches changent d'écran : le focus suit le bouton choisi, reconstruit.
  if (focused) pick.querySelector(":checked").focus();
  $("#ddc-screens").replaceChildren(...(cur ? ddcScreen(cur) : []));
}

/** Deux champs « de … à … % » pour une plage. */
function rangeInputs(id, range, label, onSave) {
  const field = (i, v) =>
    el("input", {
      id: `${id}-${i}`,
      class: "input num",
      type: "number",
      min: 0,
      max: 100,
      value: v,
      "aria-label": t(i ? "{0}, maximum en %" : "{0}, minimum en %", label),
      onchange: () => {
        const r = [Number(lo.value), Number(hi.value)];
        if (!(r[0] >= 0 && r[1] <= 100 && r[0] < r[1])) {
          toast(t("Plage invalide : le minimum doit rester sous le maximum"), "error");
          [lo.value, hi.value] = range;
          return;
        }
        onSave(r);
      },
    });
  const lo = field(0, range[0]);
  const hi = field(1, range[1]);
  return el("div", { class: "range-inputs pair" }, lo, el("span", { text: t("à") }), hi, el("span", { text: "%" }));
}

function ddcScreen(m) {
  const sc = S.screens[m.key];
  const k = safeId(m.key);
  // Champs à modifier, ou fonction du dernier état enregistré (listes de réglages).
  const save = (change) => saveScreen(m.key, typeof change === "function" ? change : () => change);
  const ext = !m.internal;
  const auto = S.auto_vcp[m.key] ?? 0x10;

  const rows = [
    row(
      t("Nom dans le panneau"),
      null,
      el("input", { id: `dn-${k}`, class: "input", value: sc.name, placeholder: m.name, maxlength: 40, "aria-label": t("Nom dans le panneau"), onchange: (e) => save({ name: e.target.value }) }),
    ),
    row(t("Afficher dans le panneau"), null, switchInput(`dh-${k}`, !sc.hidden, t("Afficher dans le panneau"), (e) => save({ hidden: !e.target.checked }))),
    row(t("Plage de luminosité"), t("Harmonise des écrans qui n'éclairent pas pareil"), rangeInputs(`dr-${k}`, sc.range, t("Plage de luminosité"), (range) => save({ range }))),
  ];
  if (ext) {
    rows.push(
      row(
        t("Code de la luminosité"),
        t("Si le curseur ne change rien, essayez un autre code"),
        el(
          "select",
          { id: `dv-${k}`, "aria-label": t("Code de la luminosité"), onchange: (e) => save({ vcp: e.target.value ? Number(e.target.value) : null }) },
          el("option", { value: "", selected: sc.vcp == null, text: t("Automatique ({0})", hex(auto)) }),
          ...[0x10, 0x13, 0x6b, 0x12].map((c) => el("option", { value: c, selected: sc.vcp === c, text: `${hex(c)} · ${vcpName(c)}` })),
        ),
      ),
      row(t("Bloquer DDC/CI"), t("Pour un écran qui ralentit ou fige le PC quand on l'interroge"), switchInput(`db-${k}`, sc.blocked, t("Bloquer DDC/CI"), (e) => save({ blocked: e.target.checked }))),
    );
  }

  const toggle = ext && !sc.blocked && inputToggleRows(m, sc, k, save);
  if (toggle?.length) rows.push(el("div", { class: "row-group" }, ...toggle));

  const out = [el("h2", { class: "group-title" }, m.name, el("span", { class: "group-meta", text: m.connector })), el("div", { class: "stack" }, ...rows)];
  if (!ext || sc.blocked) return out;

  const state = CAPS[m.key];
  const feats = [];
  if (state === "loading") {
    feats.push(el("p", { class: "note", text: t("Lecture des commandes de l'écran…") }));
  } else if (state) {
    feats.push(
      el(
        "div",
        { class: "row" },
        el("div", { class: "row-label" }, el("span", { text: t("Commandes illisibles") }), el("small", { text: `${state}. ${t("Vérifiez que DDC/CI est activé dans le menu de l'écran.")}` })),
        el("button", { class: "btn", onclick: () => (delete CAPS[m.key], loadCaps(true)) }, t("Réessayer")),
      ),
    );
  }
  const brightness = sc.vcp ?? auto;
  const codes = new Set(Object.keys(sc.caps).map(Number).filter((c) => !VCP_SYSTEM.has(c) && c !== brightness));
  for (const f of sc.features) codes.add(f.code);
  // Un groupe repliable par famille : fermé, son titre dit les réglages activés ; ouvert, un
  // réglage par ligne, ses options en retrait dessous.
  const sorted = [...codes].sort((a, b) => a - b);
  for (const [id, name] of FAMILIES) {
    const list = sorted.filter((c) => familyOf(c) === id);
    if (!list.length) continue;
    const on = list.filter((c) => sc.features.some((f) => f.code === c)).map(vcpName);
    feats.push(fold(`ddc-${id}`, t(name), on.join(", ") || t("Aucun réglage activé"), el("div", { class: "row-group" }, ...list.flatMap((c) => featureRows(m, sc, c, save)))));
  }
  feats.push(
    row(
      t("Ajouter un code VCP"),
      t("Un réglage que l'écran n'annonce pas"),
      el("button", { id: `da-${k}`, class: "btn", "aria-label": t("Ajouter un code VCP"), onclick: () => addCode(sc, save) }, t("Ajouter…")),
    ),
  );
  if (hasCaps(sc)) feats.push(capsList(sc));
  out.push(el("h2", { class: "group-title", text: t("Réglages dans le panneau") }), el("div", { class: "stack" }, ...feats));
  return out;
}

/** Familles de réglages, dans l'ordre de la page ; l'id retient le groupe ouvert ou fermé. */
const FAMILIES = [
  ["image", "Image"],
  ["color", "Couleur"],
  ["sound", "Son"],
  ["other", "Autres"],
];

/** Famille d'un réglage dans la page, d'après les codes MCCS. */
function familyOf(code) {
  if ([0x12, 0x13, 0x6b, 0x72, 0x86, 0x87, 0xdc].includes(code)) return "image";
  if ([0x0c, 0x14, 0x16, 0x18, 0x1a, 0x6c, 0x6e, 0x70, 0x8a, 0x90].includes(code)) return "color";
  if ([0x62, 0x8d].includes(code)) return "sound";
  return "other";
}

/**
 * Bascule d'entrée par raccourci : un KVM logiciel pour un écran branché à deux machines.
 * Proposée dès que l'écran annonce au moins deux entrées.
 */
function inputToggleRows(m, sc, k, save) {
  const inputs = vcpValues(sc, VCP_INPUT);
  if (inputs.length < 2) return [];
  const pair = sc.inputs ?? [];
  const selects = [0, 1].map((i) =>
    el(
      "select",
      { id: `di${i}-${k}`, "aria-label": i ? t("Seconde entrée") : t("Première entrée"), onchange: onPick },
      el("option", { value: "", selected: pair[i] == null, text: t("Aucune") }),
      ...inputs.map((v) => el("option", { value: v, selected: pair[i] === v, text: vcpValueName(VCP_INPUT, v) })),
    ),
  );
  function onPick() {
    const [a, b] = selects.map((s) => (s.value ? Number(s.value) : null));
    if (a == null || b == null) {
      if (sc.inputs) save({ inputs: null });
      return;
    }
    if (a === b) {
      toast(t("Choisissez deux entrées différentes"), "error");
      selects.forEach((s, i) => (s.value = pair[i] ?? ""));
      return;
    }
    save({ inputs: [a, b] });
  }
  const keys = sc.input_hotkey ? keyParts(sc.input_hotkey) : null;
  const what = t("basculer l'entrée de {0}", m.name);
  const hotkey = el(
    "button",
    {
      id: `dk-${k}`,
      class: "btn hotkey",
      disabled: !sc.inputs && !keys,
      "aria-label": keys ? t("Raccourci pour {0} : {1}", what, keys.join(" ")) : t("Choisir un raccourci pour {0}", what),
      onclick: async () => {
        const combo = await askHotkey(sc.input_hotkey, t("Appuyez sur la combinaison qui basculera l'entrée de {0}, où que vous soyez.", m.name));
        if (combo !== undefined) run("input_hotkey", { key: m.key, hotkey: combo });
      },
    },
    ...(keys ? spaced(keys.map((x) => el("kbd", { text: x }))) : [t("Choisir…")]),
  );
  return [
    el(
      "div",
      { class: "row" },
      el("div", { class: "row-label" }, el("span", { text: t("Bascule d'entrée par raccourci") }), el("small", { text: t("Entre deux entrées, pour un écran partagé par deux machines") })),
      el("div", { class: "range-inputs pair large" }, selects[0], el("span", { text: t("et") }), selects[1]),
    ),
    el(
      "div",
      { class: "row sub" },
      el(
        "div",
        { class: "row-label" },
        el("span", { text: t("Raccourci") }),
        el("small", { text: sc.inputs ? t("Change la source affichée : l'écran peut quitter ce PC") : t("Choisissez d'abord les deux entrées") }),
      ),
      hotkey,
    ),
  ];
}

function featureRows(m, sc, code, save) {
  const k = `${safeId(m.key)}-${code}`;
  const f = sc.features.find((x) => x.code === code);
  const values = vcpValues(sc, code);
  const kind = code === VCP_POWER ? t("bouton marche/arrêt") : values.length ? t("{0} choix", values.length) : t("curseur");
  const warn = { [VCP_INPUT]: t("change la source affichée, l'écran peut quitter ce PC"), [VCP_POWER]: t("certains écrans ne se rallument qu'avec leur bouton") }[code];
  const toggle = switchInput(`df-${k}`, !!f, t("Afficher {0} dans le panneau", vcpName(code)), (e) => {
    const on = e.target.checked;
    save((s) => ({ features: [...s.features.filter((x) => x.code !== code), ...(on ? [{ code, range: [0, 100], linked: false, stop: 100 }] : [])] }));
  });
  const label = el(
    "div",
    { class: "row-label feature-label" },
    el("span", {}, icon(vcpIcon(code)), vcpName(code)),
    el("small", { text: [hex(code), kind, warn].filter(Boolean).join(" · ") }),
  );
  const rows = [el("div", { class: "row" }, label, toggle)];
  if (!f || values.length || code === VCP_POWER) return rows;

  const patch = (p) => save((s) => ({ features: s.features.map((x) => (x.code === code ? { ...x, ...p } : x)) }));
  const linked = switchInput(`dl-${k}`, f.linked, t("Suit la luminosité"), (e) => patch({ linked: e.target.checked }));
  const stop = el("input", {
    id: `ds-${k}`,
    class: "input num",
    type: "number",
    min: 1,
    max: 100,
    value: f.stop,
    "aria-label": t("Luminosité à laquelle {0} atteint son maximum, en %", vcpName(code)),
    onchange: (e) => patch({ stop: Math.min(100, Math.max(1, Number(e.target.value) || 100)) }),
  });
  rows.push(
    el(
      "div",
      { class: "row sub" },
      el("div", { class: "row-label" }, el("span", { text: t("Plage") }), el("small", { text: t("Partie de la plage de l'écran parcourue par le curseur") })),
      rangeInputs(`dfr-${k}`, f.range, vcpName(code), (range) => patch({ range })),
    ),
    el(
      "div",
      { class: "row sub" },
      el("div", { class: "row-label" }, el("span", { text: t("Suit la luminosité") }), el("small", { text: f.linked ? t("Atteint son maximum à ce niveau de luminosité") : t("Quitte le panneau et suit le curseur de luminosité") })),
      el("div", { class: "range-inputs" }, f.linked && stop, f.linked && el("span", { text: "%" }), linked),
    ),
  );
  return rows;
}

async function addCode(sc, save) {
  const v = await askName(t("Ajouter un code VCP"), "", t("Ajouter"), t("Code hexadécimal, par exemple 0x87"));
  if (v == null) return;
  const code = /^(0x)?[0-9a-f]{1,2}$/i.test(v) ? parseInt(v.replace(/^0x/i, ""), 16) : NaN;
  if (!(code > 0 && code <= 0xff)) return toast(t("Code invalide : entrez une valeur de 0x01 à 0xFF"), "error");
  if (VCP_SYSTEM.has(code)) return toast(t("Ce code est une commande (remise à zéro…), pas un réglage"), "error");
  if (sc.features.some((f) => f.code === code)) return toast(t("Ce réglage est déjà dans le panneau"), "warn");
  save((s) => ({ features: [...s.features.filter((f) => f.code !== code), { code, range: [0, 100], linked: false, stop: 100 }] }));
}

/** Tous les codes annoncés par l'écran, pour le diagnostic. */
function capsList(sc) {
  const codes = Object.keys(sc.caps).map(Number).sort((a, b) => a - b);
  return fold(
    "ddc-caps",
    t("Codes annoncés par l'écran"),
    t("{0} codes, pour un diagnostic", codes.length),
    el(
      "dl",
      { class: "caps" },
      ...codes.flatMap((c) => [
        el("dt", { text: hex(c) }),
        el("dd", { text: vcpName(c) + (sc.caps[c].length ? ` : ${sc.caps[c].map((v) => vcpValueName(c, v)).join(", ")}` : "") }),
      ]),
    ),
  );
}

// ------------------------------------------------------------ branchements

$("#off-mode").addEventListener("change", (e) => savePanel({ off: e.target.value }));
$("#power-signal").addEventListener("change", (e) => savePanel({ power: Number(e.target.value) }));
$("#ddc-reread").addEventListener("click", () => loadCaps(true));
// Saisie terminée : la vue mise de côté pendant la frappe est reconstruite.
$("#ddc-screens").addEventListener("focusout", () => ddcStale && setTimeout(renderDdc, 0));
