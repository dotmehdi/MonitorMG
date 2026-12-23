"use strict";
// Panneau ouvert d'un clic sur l'icône de notification : luminosité de chaque écran,
// réglages DDC/CI choisis dans la fenêtre principale, éclairage nocturne de Windows,
// profils, extinction des écrans.
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const win = window.__TAURI__.window.getCurrentWindow();
let S = null;
let holding = false; // curseur tenu : pas de reconstruction sous le pointeur

const glyph = (g) => el("span", { class: "i", "aria-hidden": "true", text: g });
/** Message en bas du panneau ; le panneau grandit pour le montrer sans rogner la liste. */
function say(text) {
  $("#msg").textContent = text ?? "";
  if (S) fit();
}
const close = () => win.close();

/**
 * Ligne à curseur : icône, curseur, valeur. `value` null : en attente de l'écran.
 * `caption` : nom affiché à côté de l'icône, quand elle ne suffit pas à reconnaître le réglage.
 */
function sliderRow({ id, label, icon, caption, value, onChange }) {
  const out = el("output", { class: "level-value", for: id });
  const input = el("input", { id, type: "range", min: 0, max: 100, step: 1, value: value ?? 0, "aria-label": label, disabled: value == null });
  const row = el(
    "div",
    { class: caption ? "fly-feature named" : "fly-feature", title: label },
    el("span", { class: "fly-icon i", "aria-hidden": "true", text: icon }),
    caption && el("span", { class: "fly-label", "aria-hidden": "true", text: caption }),
    el("span", { class: "slider" }, input),
    out,
  );
  const show = (v) => {
    row.style.setProperty("--v", v);
    out.textContent = `${v}${NNBSP}%`;
    input.setAttribute("aria-valuetext", out.textContent);
  };
  const send = latest(onChange, (e) => say(t("{0} : {1}", label, e)));
  input.addEventListener("input", () => {
    show(input.valueAsNumber);
    send(input.valueAsNumber);
  });
  input.addEventListener("pointerdown", () => {
    holding = true;
    document.addEventListener("pointerup", () => (holding = false), { once: true });
  });
  // La molette règle le curseur survolé, comme dans le panneau de volume de Windows.
  input.addEventListener("wheel", (e) => {
    if (input.disabled) return;
    e.preventDefault();
    input.valueAsNumber = Math.min(100, Math.max(0, input.valueAsNumber + (e.deltaY < 0 ? 2 : -2)));
    input.dispatchEvent(new Event("input"));
  }, { passive: false });
  const set = (v) => {
    input.disabled = v == null;
    row.classList.toggle("silent", v == null);
    if (v == null) {
      out.textContent = t("Sans réponse");
      row.style.setProperty("--v", 0);
      return;
    }
    input.value = v;
    show(v);
  };
  if (value == null) out.textContent = "…";
  else show(value);
  return { node: row, set };
}

/** Réglage à choix (entrée, préréglage couleur…) : une puce par valeur annoncée par l'écran. */
function choiceRow(m, sc, code) {
  const name = `c-${m.key.replace(/[^\w-]/g, "")}-${code}`;
  const hint = el("p", { class: "fly-hint" });
  let current = null;
  let armed = null;
  const chips = vcpValues(sc, code).map((v) => {
    const input = el("input", { type: "radio", name, value: v, disabled: true });
    input.addEventListener("change", async () => {
      // Changer d'entrée fait quitter ce PC à l'écran : on confirme d'un second clic.
      if (code === VCP_INPUT && armed !== v) {
        armed = v;
        hint.textContent = t("L'écran affichera {0} et quittera ce PC. Cliquez à nouveau pour confirmer.", vcpValueName(code, v));
        fit();
        set(current);
        return;
      }
      armed = null;
      if (hint.textContent) {
        hint.textContent = "";
        fit();
      }
      try {
        await invoke("ddc_set", { key: m.key, code, value: v });
        current = v;
      } catch (e) {
        say(t("{0} : {1}", vcpName(code), e));
        set(current);
      }
    });
    return el("label", { class: "chip", title: vcpValueName(code, v) }, input, el("span", { text: vcpValueName(code, v) }));
  });
  const set = (v) => {
    current = v;
    for (const c of chips) {
      const i = c.querySelector("input");
      i.disabled = false;
      i.checked = Number(i.value) === v;
    }
  };
  const grid = el("div", { class: "fly-chips", role: "radiogroup", "aria-label": vcpName(code) }, ...chips);
  grid.style.setProperty("--cols", nameColumns(chips.map((c) => c.title), 270));
  const node = el(
    "div",
    { class: "fly-choice" },
    el("div", { class: "fly-choice-head" }, el("span", { class: "fly-icon i", "aria-hidden": "true", text: vcpIcon(code) }), el("span", { class: "fly-label", text: vcpName(code) })),
    grid,
    hint,
  );
  return { node, set };
}

const screenOf = (m) => S.screens[m.key] ?? {};
const nameOf = (m) => screenOf(m).name || m.name;
// Écrans dupliqués compris : même image, mais chacun sa luminosité.
const shown = (m) => m.active && !screenOf(m).hidden;

function monitorBlock(m, withBrightness) {
  const sc = screenOf(m);
  const feats = (sc.features ?? []).filter((f) => !f.linked);
  const power = feats.some((f) => f.code === VCP_POWER);
  const controls = new Map();
  const id = (code) => `f-${m.key.replace(/[^\w-]/g, "")}-${code}`;

  const head = el("div", { class: "fly-mon-head" }, el("h2", { class: "fly-name", text: nameOf(m) }));
  let powerBtn = null;
  if (power) {
    powerBtn = el("button", { class: "icon-btn", title: t("Éteindre l'écran"), "aria-label": t("Éteindre {0}", nameOf(m)), disabled: true }, glyph("\uE7E8"));
    powerBtn.addEventListener("click", async () => {
      try {
        // Éteint (ou état inconnu) : on allume ; allumé : on éteint. Jamais d'extinction à l'aveugle.
        const on = powerBtn.getAttribute("aria-pressed") === "true";
        controls.get(VCP_POWER)?.(await invoke("ddc_power", { key: m.key, on }));
      } catch (e) {
        say(String(e));
      }
    });
    controls.set(VCP_POWER, (v) => {
      // Valeur D6 : 1 allumé, autre chose éteint ; null : état illisible, on propose d'allumer.
      const off = v !== 1;
      powerBtn.disabled = false;
      powerBtn.setAttribute("aria-pressed", String(off));
      powerBtn.title = off ? t("Allumer l'écran") : t("Éteindre l'écran");
      powerBtn.setAttribute("aria-label", t(off ? "Allumer {0}" : "Éteindre {0}", nameOf(m)));
    });
    head.append(powerBtn);
  }

  // Plusieurs réglages à la même icône (les trois gains, netteté et codes du fabricant,
  // rétroéclairage et luminosité) : leurs curseurs portent leur nom.
  const bright = withBrightness && m.brightness != null;
  const icons = [...(bright ? [vcpIcon(0x10)] : []), ...feats.filter((f) => f.code !== VCP_POWER).map((f) => vcpIcon(f.code))];
  const shared = (code) => icons.filter((i) => i === vcpIcon(code)).length > 1;
  const rows = [];
  if (bright) {
    rows.push(sliderRow({ id: id(0x10), label: t(m.soft ? "Luminosité logicielle de {0}" : "Luminosité de {0}", nameOf(m)), icon: "", value: m.brightness, onChange: (pct) => invoke("set_brightness", { key: m.key, pct }) }).node);
  }
  for (const f of feats) {
    if (f.code === VCP_POWER) continue;
    const c = vcpDiscrete(sc, f.code)
      ? choiceRow(m, sc, f.code)
      : sliderRow({ id: id(f.code), label: t("{0} de {1}", vcpName(f.code), nameOf(m)), icon: vcpIcon(f.code), caption: shared(f.code) && vcpName(f.code), value: null, onChange: (value) => invoke("ddc_set", { key: m.key, code: f.code, value }) });
    controls.set(f.code, c.set);
    rows.push(c.node);
  }
  if (!rows.length && !power) return null;
  const block = el("section", { class: "fly-mon" }, head, ...rows);
  if (feats.length) {
    invoke("ddc_values", { key: m.key })
      .then((vals) => {
        for (const { code, value } of vals) controls.get(code)?.(value);
      })
      .catch((e) => {
        for (const set of controls.values()) set(null);
        say(String(e));
      });
  }
  return block;
}

/** Éclairage nocturne de Windows : interrupteur et intensité, si la page le propose. */
function nightBlock() {
  const n = S.night;
  if (!n || !S.panel.night) return null;
  const toggle = el("input", {
    id: "night-on",
    type: "checkbox",
    role: "switch",
    class: "switch",
    checked: n.on,
    "aria-label": t("Éclairage nocturne"),
    onchange: async (e) => {
      try {
        await invoke("night_on", { on: e.target.checked, panel: true });
      } catch (err) {
        e.target.checked = !e.target.checked;
        say(String(err));
      }
    },
  });
  const head = el("div", { class: "fly-mon-head" }, el("h2", { class: "fly-name", text: t("Éclairage nocturne") }), toggle);
  const level = sliderRow({ id: "night-level", label: t("Intensité de l'éclairage nocturne"), icon: "\uF08C", value: n.strength, onChange: (pct) => invoke("night_strength", { pct }) });
  return el("section", { class: "fly-mon" }, head, level.node);
}

function render() {
  const list = $("#list");
  const mons = S.monitors.filter(shown);
  const dimmable = mons.filter((m) => m.brightness != null);
  const linked = S.panel.linked && dimmable.length > 1;
  const link = $("#link");
  link.hidden = dimmable.length < 2;
  link.setAttribute("aria-pressed", String(linked));

  const blocks = [];
  if (linked) {
    const send = (pct) => dimmable.reduce((p, m) => p.then(() => invoke("set_brightness", { key: m.key, pct })), Promise.resolve());
    const all = sliderRow({ id: "all", label: t("Luminosité de tous les écrans"), icon: "", value: dimmable[0].brightness, onChange: send });
    blocks.push(el("section", { class: "fly-mon" }, el("div", { class: "fly-mon-head" }, el("h2", { class: "fly-name", text: t("Tous les écrans") })), all.node));
  }
  blocks.push(...mons.map((m) => monitorBlock(m, !linked)).filter(Boolean));
  const night = nightBlock();
  if (!blocks.length) {
    blocks.push(
      el(
        "div",
        { class: "fly-empty" },
        el("p", { text: t("Aucun écran ne répond en DDC/CI. Activez DDC/CI dans le menu de l'écran, puis choisissez ses réglages.") }),
        el("button", { class: "btn", onclick: () => invoke("open_main", { view: "ddc" }) }, t("Réglages DDC/CI")),
      ),
    );
  }
  if (night) blocks.push(night);
  list.replaceChildren(...blocks);

  const profiles = S.profiles;
  $("#foot").hidden = !profiles.length;
  if (profiles.length) $("#profiles").style.setProperty("--cols", nameColumns(profiles.map((p) => p.name), 302));
  $("#profiles").replaceChildren(
    ...profiles.map((p) =>
      el("button", {
        class: "fly-profile",
        "aria-pressed": String(p.active),
        text: p.name,
        title: p.name,
        onclick: async () => {
          say(t("Application en cours…"));
          try {
            const warn = await invoke("profile_apply", { id: p.id, panel: true });
            say(warn || "");
            loadSoon();
          } catch (e) {
            say(String(e));
          }
        },
      }),
    ),
  );
  fit();
}

/** La fenêtre prend la hauteur du panneau, sans dépasser l'écran. */
function fit() {
  const fly = $("#fly");
  fly.hidden = false;
  fly.style.maxHeight = "none";
  const h = fly.offsetHeight + 24; // marge transparente de la page, 12 px de chaque côté
  fly.style.maxHeight = "";
  invoke("flyout_fit", { h }).catch(() => {});
}

async function load() {
  if (holding) return setTimeout(load, 300);
  try {
    S = await invoke("state");
  } catch (e) {
    say(String(e));
    return;
  }
  const root = document.documentElement.style;
  root.setProperty("--accent-d", S.accent[0]);
  root.setProperty("--accent-l", S.accent[1]);
  render();
}

$("#link").addEventListener("click", async () => {
  S.panel.linked = !S.panel.linked;
  render();
  try {
    await invoke("set_panel", { panel: S.panel });
  } catch (e) {
    say(String(e));
  }
});
$("#off").addEventListener("click", () => invoke("screens_off_now").finally(close));
$("#settings").addEventListener("click", () => invoke("open_main", { view: "ddc" }));
document.addEventListener("keydown", (e) => e.key === "Escape" && close());
document.addEventListener("contextmenu", (e) => e.preventDefault());
// `changed` arrive souvent en même temps que la fin d'une action : un seul rechargement,
// qui relit en DDC/CI chaque réglage affiché.
let loadTimer;
function loadSoon() {
  clearTimeout(loadTimer);
  loadTimer = setTimeout(load, 120);
}
listen("changed", loadSoon);
load();
