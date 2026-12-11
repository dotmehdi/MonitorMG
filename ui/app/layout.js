"use strict";
// Vue Disposition : plan des écrans (tuiles, glisser-déposer, aimantation) et inspecteur de l'écran choisi.
// Chargé avant app.js (index.html) : l'état (S), run(), toast() et les outils partagés
// viennent de app.js et ne servent qu'une fois tout chargé.

function stageMessage(text) {
  const m = $("#stage-msg");
  m.textContent = text ?? "";
  m.hidden = !text;
}

const numbered = () => S.monitors.map((m, i) => ({ ...m, n: i + 1 }));
/** Écran qui porte l'image : lui-même, ou celui qu'il duplique. Sa tuile le représente. */
const sourceOf = (key) => S.monitors.find((m) => m.key === key)?.mirror_of ?? key;

function renderCanvas() {
  const canvas = $("#canvas");
  const parked = $("#parked");
  const box = $("#stage").getBoundingClientRect();
  if (!box.width) return; // vue masquée : on dessinera à son retour
  canvas.replaceChildren();
  parked.replaceChildren();
  const all = numbered();
  const act = all.filter((m) => m.active && !m.mirror_of);
  const off = all.filter((m) => !m.active);

  for (const m of off) {
    parked.append(
      el(
        "div",
        { class: "parked-item" },
        el("button", {
          class: "parked-name",
          "data-key": m.key,
          "aria-pressed": String(m.key === sel),
          onclick: () => select(m.key),
        }, el("span", { class: "parked-num", text: m.n }), m.name, el("span", { class: "parked-state", text: t("désactivé") })),
        el("button", { class: "btn", text: t("Activer"), onclick: () => setEnabled(m, true) }),
      ),
    );
  }

  if (!act.length) return stageMessage(t("Aucun écran actif détecté."));
  stageMessage(null);

  const bottom = off.length ? 56 : 0;
  const minX = Math.min(...act.map((m) => m.x));
  const minY = Math.min(...act.map((m) => m.y));
  const bw = Math.max(...act.map((m) => m.x + m.w)) - minX;
  const bh = Math.max(...act.map((m) => m.y + m.h)) - minY;
  // Marge autour de la disposition : de la place pour glisser un écran sur les côtés.
  const avg = act.reduce((s, m) => s + m.w, 0) / act.length;
  const k = Math.min((box.width - 48) / (bw + avg * 0.3), (box.height - 48 - bottom) / (bh + avg * 0.12));
  view = {
    k,
    minX,
    minY,
    ox: (box.width - bw * k) / 2,
    oy: (box.height - bottom - bh * k) / 2,
  };

  for (const m of act) canvas.append(tile(m, all.filter((o) => o.mirror_of === m.key), act));
}

function place(node, x, y, w, h) {
  node.style.left = `${view.ox + (x - view.minX) * view.k}px`;
  node.style.top = `${view.oy + (y - view.minY) * view.k}px`;
  node.style.width = `${w * view.k}px`;
  node.style.height = `${h * view.k}px`;
}

function moveTo(m, others, to) {
  const list = others.map((o) => [o.key, o.x, o.y]).concat([[m.key, Math.round(to.x), Math.round(to.y)]]);
  return run("set_positions", { list });
}

/** Tuile d'un écran ; des écrans dupliqués partagent la leur, numérotée « 1 | 2 » comme dans Windows. */
function tile(m, mirrors, act) {
  const group = [m, ...mirrors];
  const name = group.map((o) => o.name).join(" + ");
  const nums = group.map((o) => o.n);
  const res = `${m.w} × ${m.h} · ${m.hz} Hz`;
  const b = el(
    "button",
    {
      class: "tile" + (act.length < 2 ? " single" : ""),
      "aria-pressed": String(m.key === sourceOf(sel)),
      // Le texte affiché, dans l'ordre : numéros, nom, mode.
      "aria-label": t("Écran {0}, {1}, {2}", nums.join(" "), name, res) + (m.primary ? t(", principal") : ""),
      "aria-keyshortcuts": act.length > 1 ? "ArrowLeft ArrowRight ArrowUp ArrowDown" : null,
      // Les petites tuiles n'affichent que leur numéro : l'infobulle garde le reste lisible.
      title: `${name}\n${res}`,
      "data-key": m.key,
    },
    // Le trait entre les numéros est tracé en CSS : le caractère « | » descendait sur le nom.
    ...spaced([
      el("span", { class: "num" }, ...spaced(nums.map((n) => el("span", { text: n })))),
      el("span", { class: "name", text: name }),
      el("span", { class: "res", text: res }),
    ]),
    m.primary && el("span", { class: "taskbar", "aria-hidden": "true" }),
  );
  place(b, m.x, m.y, m.w, m.h);
  b.style.setProperty("--num", `${Math.round(Math.max(16, Math.min(56, m.h * view.k * 0.3)))}px`);

  // Un clic sur la tuile d'écrans dupliqués garde celui déjà choisi parmi eux.
  b.addEventListener("click", () => {
    if (!b.dataset.dragged && sourceOf(sel) !== m.key) select(m.key);
  });
  if (act.length < 2) return b;
  const others = act.filter((o) => o.key !== m.key);

  // Clavier : la flèche cherche la première place aimantée dans sa direction.
  b.addEventListener("keydown", (e) => {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!dir) return;
    e.preventDefault();
    select(m.key);
    for (let step = 0.25; step <= 4; step += 0.25) {
      const to = snap({ x: m.x + dir[0] * m.w * step, y: m.y + dir[1] * m.h * step, w: m.w, h: m.h }, others);
      if ((to.x - m.x) * dir[0] + (to.y - m.y) * dir[1] > 0) return moveTo(m, others, to);
    }
  });

  b.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || busy) return;
    b.setPointerCapture(e.pointerId);
    drag = { m, node: b, sx: e.clientX, sy: e.clientY, moved: false };
  });
  b.addEventListener("pointermove", (e) => {
    if (!drag || drag.node !== b) return;
    const dx = e.clientX - drag.sx;
    const dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    b.classList.add("dragging");
    b.style.transform = `translate(${dx}px, ${dy}px)`;
    drag.to = snap({ x: m.x + dx / view.k, y: m.y + dy / view.k, w: m.w, h: m.h }, others);
    if (!drag.ghost) drag.ghost = $("#canvas").appendChild(el("div", { class: "ghost", "aria-hidden": "true" }));
    place(drag.ghost, drag.to.x, drag.to.y, m.w, m.h);
  });
  const end = (commit) => {
    if (!drag || drag.node !== b) return;
    const d = drag;
    drag = null;
    d.ghost?.remove();
    if (!d.moved) return;
    b.dataset.dragged = "1"; // le clic qui suit le glissement ne sélectionne pas
    b.classList.remove("dragging");
    const to = commit ? d.to : null;
    // Atterrissage animé sur la position aimantée, puis application.
    b.style.transform = to ? `translate(${(to.x - m.x) * view.k}px, ${(to.y - m.y) * view.k}px)` : "";
    if (!to || (to.x === m.x && to.y === m.y)) return setTimeout(() => delete b.dataset.dragged, 0);
    setTimeout(() => moveTo(m, others, to), 180);
  };
  b.addEventListener("pointerup", () => end(true));
  b.addEventListener("pointercancel", () => end(false));
  return b;
}

/** Sélection sans reconstruire le canevas : le focus clavier reste en place. */
function select(key) {
  sel = key;
  const src = sourceOf(key);
  for (const t of document.querySelectorAll("[data-key]")) t.setAttribute("aria-pressed", String(t.dataset.key === key || t.dataset.key === src));
  renderInspector();
}

// ------------------------------------------------------------ inspecteur

const ORIENT = [
  [0, t("Paysage")],
  [90, t("Portrait")],
  [180, t("Paysage retourné")],
  [270, t("Portrait retourné")],
];

function renderInspector() {
  const box = $("#inspector");
  box.replaceChildren();
  const all = numbered();
  const m = all.find((x) => x.key === sel);
  if (!m) return;
  const actives = all.filter((x) => x.active).length;
  const src = sourceOf(m.key);
  const group = all.filter((x) => x.active && (x.key === src || x.mirror_of === src));

  const meta = [el("span", { text: m.connector })];
  if (m.native) meta.push(el("span", { class: "dot", text: t("{0} × {1} natif", m.native[0], m.native[1]) }));
  if (m.primary) meta.push(el("span", { class: "badge", text: t("Principal") }));
  if (m.mirror_of) meta.push(el("span", { class: "dot", text: t("Dupliqué") }));

  const enabled = el("input", {
    id: "insp-active",
    type: "checkbox",
    role: "switch",
    class: "switch",
    "aria-label": t("Écran actif"),
    checked: m.active,
    disabled: m.active && actives < 2,
    onchange: (e) => setEnabled(m, e.target.checked),
  });

  box.append(
    el(
      "div",
      { class: "insp-head" },
      el(
        "div",
        { class: "insp-title" },
        el("h2", {}, el("span", { class: "insp-num", text: m.n }), m.name),
        el("p", { class: "meta" }, ...meta),
        group.length > 1 && memberPicker(group, m),
      ),
      el(
        "div",
        { class: "insp-actions" },
        m.active &&
          !m.primary &&
          !m.mirror_of &&
          el("button", { id: "insp-primary", class: "btn", onclick: () => run("set_primary", { key: m.key }) }, icon(""), t("Définir comme principal")),
        el("label", { class: "switch-row", title: m.active && actives < 2 ? t("Le dernier écran actif ne peut pas être désactivé") : null }, el("span", { text: m.active ? t("Actif") : t("Désactivé") }), enabled),
      ),
    ),
  );

  if (!m.active) {
    box.append(el("p", { class: "note", text: t("Cet écran est branché mais n'affiche rien. Activez-le pour régler sa résolution et sa place.") }));
    return;
  }
  // Un écran dupliqué suit l'image de sa source : seuls sa luminosité et son HDR lui sont propres.
  const own = !m.mirror_of;
  if (!own) {
    const name = all.find((x) => x.key === src)?.name ?? t("un autre écran");
    box.append(el("p", { class: "note", text: t("Affiche la même image que {0}. Résolution, mise à l'échelle et orientation se règlent depuis celui-ci.", name) }));
  }

  const cur = m.modes.find((md) => md.w === m.w && md.h === m.h);
  const resSelect = el(
    "select",
    {
      id: "insp-res",
      "aria-label": t("Résolution"),
      onchange: (e) => {
        const [w, h] = e.target.value.split("x").map(Number);
        const rates = m.modes.find((md) => md.w === w && md.h === h)?.rates ?? [];
        const hz = rates.includes(m.hz) ? m.hz : rates[0] ?? m.hz;
        run("set_mode", { key: m.key, w, h, hz });
      },
    },
    ...m.modes.map((md) =>
      el("option", {
        value: `${md.w}x${md.h}`,
        selected: md === cur,
        text: `${md.w} × ${md.h}` + (isNative(m, md) ? `  ${t("(natif)")}` : ""),
      }),
    ),
  );

  const rows = [
    m.brightness != null && row(t("Luminosité"), m.soft ? t("Logicielle : cet écran ne répond pas en DDC/CI, un voile l'assombrit") : null, brightnessSlider(m), true),
    own && row(t("Résolution"), null, resSelect),
    own && m.scale && row(t("Mise à l'échelle"), t("Taille du texte et des fenêtres"), scaleSelect(m)),
    own &&
      row(
        t("Fréquence"),
        t("Images par seconde (Hz)"),
        el(
          "div",
          { class: "chips", role: "radiogroup", "aria-label": t("Fréquence de rafraîchissement") },
          ...(cur?.rates ?? [m.hz]).map((hz) =>
            el(
              "label",
              { class: "chip" },
              el("input", {
                type: "radio",
                name: "hz",
                value: hz,
                checked: hz === m.hz,
                onchange: () => run("set_mode", { key: m.key, w: m.w, h: m.h, hz }),
              }),
              el("span", { text: hz }),
            ),
          ),
        ),
        true,
      ),
    own &&
      row(
        t("Orientation"),
        null,
        el(
          "select",
          { id: "insp-orient", "aria-label": t("Orientation"), onchange: (e) => run("set_rotation", { key: m.key, deg: Number(e.target.value) }) },
          ...ORIENT.map(([deg, label]) => el("option", { value: deg, selected: deg === m.rotation, text: label })),
        ),
      ),
    m.hdr !== null &&
      row(
        "HDR",
        t("Plage dynamique étendue"),
        el("input", {
          id: "insp-hdr",
          type: "checkbox",
          role: "switch",
          class: "switch",
          "aria-label": "HDR",
          checked: m.hdr,
          onchange: (e) => run("set_hdr", { key: m.key, on: e.target.checked }),
        }),
      ),
    // Windows associe un profil à la source : un écran dupliqué n'a pas le sien.
    S.icc_profiles && group.length === 1 && colorRow(m),
  ].filter(Boolean);
  // Une ligne seule en fin de grille prend toute la largeur.
  const narrow = rows.filter((r) => !r.classList.contains("wide"));
  if (narrow.length % 2) narrow.at(-1).classList.add("wide");
  box.append(el("div", { class: "settings" }, ...rows));
}

/** Profil de couleur pour le mode affiché (HDR ou SDR) : celui choisi ici, que MonitorMG
 *  réassocie quand Windows l'oublie (dock, autre port), ou celui de Windows. */
function colorRow(m) {
  const hdr = m.hdr === true;
  const chosen = S.screens[m.key]?.[hdr ? "icc_hdr" : "icc"] ?? null;
  const label = hdr ? t("Profil de couleur HDR") : t("Profil de couleur");
  // Un profil choisi puis désinstallé reste affiché : c'est encore celui que MonitorMG remet.
  const list = !chosen || S.icc_profiles.includes(chosen) ? S.icc_profiles : [chosen, ...S.icc_profiles];
  const hint = chosen ? t("Réassocié à chaque branchement") : m.icc ? t("Windows applique {0}", m.icc) : t("Windows n'en applique aucun");
  const pick = el(
    "select",
    { id: "insp-icc", "aria-label": label, onchange: (e) => run("set_color_profile", { key: m.key, name: e.target.value || null }) },
    el("option", { value: "", selected: !chosen, text: t("Celui de Windows") }),
    ...list.map((n) => el("option", { value: n, selected: n === chosen, text: n })),
  );
  const add = el("button", { class: "btn", id: "insp-icc-import", "aria-label": t("Importer un profil de couleur pour {0}", m.name), onclick: () => importColorProfile(m) }, icon(""), t("Importer…"));
  return row(label, hint, el("span", { class: "range-inputs" }, pick, add), true);
}

/** Installe dans Windows un profil choisi sur le disque (envoyé brut, son nom dans un
 *  en-tête) et l'associe à l'écran ; Windows refuse ce qui n'est pas un profil d'écran. */
function importColorProfile(m) {
  const input = $("#icc-file");
  input.value = "";
  input.onchange = async () => {
    const f = input.files[0];
    if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    try {
      await invoke("color_import", bytes, { headers: { "x-file": encodeURIComponent(f.name), "x-key": encodeURIComponent(m.key) } });
    } catch (e) {
      toast(String(e), "error");
    }
    refreshSoon();
  };
  input.click();
}

/** Écrans dupliqués : une tuile pour tous, on choisit ici celui à régler. */
function memberPicker(group, m) {
  return el(
    "div",
    { class: "segmented members", role: "radiogroup", "aria-label": t("Écrans dupliqués") },
    ...group.map((x) =>
      el(
        "label",
        {},
        el("input", {
          type: "radio",
          name: "member",
          value: x.key,
          checked: x.key === m.key,
          onchange: () => {
            select(x.key);
            $('input[name="member"]:checked')?.focus();
          },
        }),
        el("span", {}, el("b", { text: x.n }), x.name),
      ),
    ),
  );
}

function isNative(m, md) {
  if (!m.native) return false;
  const [w, h] = m.native;
  return (md.w === w && md.h === h) || (md.w === h && md.h === w);
}

function scaleSelect(m) {
  return el(
    "select",
    { id: "insp-scale", "aria-label": t("Mise à l'échelle"), onchange: (e) => run("set_scale", { key: m.key, pct: Number(e.target.value) }) },
    ...m.scale.options.map((p) =>
      el("option", {
        value: p,
        selected: p === m.scale.current,
        text: `${p}${NNBSP}%` + (p === m.scale.recommended ? `  ${t("(recommandé)")}` : ""),
      }),
    ),
  );
}

/** DDC/CI est lent : une requête à la fois pendant le glissement, la dernière valeur gagne. */
function brightnessSlider(m) {
  const box = el("div", { class: "level" });
  const out = el("output", { class: "level-value" });
  const input = el("input", { id: "insp-bright", type: "range", min: 0, max: 100, step: 1, value: m.brightness, "aria-label": t("Luminosité") });
  const show = (v) => {
    box.style.setProperty("--v", v);
    out.textContent = `${v}${NNBSP}%`;
    input.setAttribute("aria-valuetext", `${v}${NNBSP}%`);
  };
  const send = latest(
    async (pct) => {
      await invoke("set_brightness", { key: m.key, pct });
      const live = S.monitors.find((x) => x.key === m.key);
      if (live) live.brightness = pct;
    },
    (e) => {
      toast(String(e), "error");
      refreshSoon();
    },
  );
  input.addEventListener("input", () => {
    show(input.valueAsNumber);
    send(input.valueAsNumber);
  });
  // Pas de rafraîchissement tant que le curseur est tenu : il serait reconstruit sous le pointeur.
  input.addEventListener("pointerdown", () => {
    sliding = true;
    document.addEventListener("pointerup", () => (sliding = false), { once: true });
  });
  show(m.brightness);
  box.append(el("span", { class: "slider" }, input), out);
  return box;
}

function setEnabled(m, on) {
  run("set_enabled", { key: m.key, on });
}

// ------------------------------------------------------------ branchements

$("#identify").addEventListener("click", () => run("identify_cmd"));
$("#topology").addEventListener("change", (e) => run("set_topology", { kind: e.target.value }));
