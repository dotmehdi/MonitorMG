"use strict";
// Raccourcis clavier : saisie d'une combinaison, raccourcis des profils et des actions.
// Chargé avant app.js (index.html) : l'état (S), run(), toast() et les outils partagés
// viennent de app.js et ne servent qu'une fois tout chargé.

// ------------------------------------------------------------ raccourcis clavier

const KEY_NAMES = {
  Super: "Win",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Space: t("Espace"),
  PageUp: t("Pg préc"),
  PageDown: t("Pg suiv"),
  Insert: t("Inser"),
  Delete: t("Suppr"),
  Home: t("Début"),
  End: t("Fin"),
};

function keyParts(acc) {
  return acc.split("+").map((k) => KEY_NAMES[k] ?? k.replace(/^Digit|^Key/, "").replace(/^Numpad/, t("Pavé ")));
}

async function hotkeyProfile(p) {
  const combo = await askHotkey(p.hotkey, t("Appuyez sur la combinaison qui appliquera {0}, où que vous soyez.", p.name));
  if (combo !== undefined) run("profile_hotkey", { id: p.id, hotkey: combo });
}

const ACTIONS = {
  "@off": ["off_hotkey", "Appuyez sur la combinaison qui éteindra les écrans, où que vous soyez."],
  "@up": ["up_hotkey", "Appuyez sur la combinaison qui montera la luminosité de tous les écrans, où que vous soyez."],
  "@down": ["down_hotkey", "Appuyez sur la combinaison qui baissera la luminosité de tous les écrans, où que vous soyez."],
  "@night": ["night_hotkey", "Appuyez sur la combinaison qui allumera ou éteindra l'éclairage nocturne, où que vous soyez."],
};

async function hotkeyAction(action) {
  const [field, text] = ACTIONS[action];
  const combo = await askHotkey(S[field], t(text));
  if (combo !== undefined) run("action_hotkey", { action, hotkey: combo });
}

/** Saisit une combinaison. Renvoie la nouvelle (null : effacée), ou undefined sans changement. */
async function askHotkey(current, text) {
  current = current ?? null;
  let combo = current;
  const keys = el("div", { class: "keys", "aria-live": "polite" });
  const warn = el("p", { class: "warn" });
  const draw = (parts) =>
    keys.replaceChildren(...(parts?.length ? parts.map((k) => el("kbd", { text: k })) : [el("span", { class: "muted", text: t("Aucun raccourci") })]));
  draw(combo && keyParts(combo));

  const dlg = $("#dlg");
  const onKey = (e) => {
    const plain = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
    if (e.key === "Tab" || e.key === "Escape") return;
    if (plain && (e.key === "Enter" || e.key === " ") && e.target.tagName === "BUTTON") return;
    e.preventDefault();
    e.stopPropagation();
    const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
    if (["Control", "Alt", "Shift", "Meta", "OS", "AltGraph"].includes(e.key)) return draw(mods.map((k) => KEY_NAMES[k] ?? k));
    if (!mods.length && !/^F\d+$/.test(e.code)) {
      warn.textContent = t("Ajoutez Ctrl, Alt ou Win à la touche.");
      return;
    }
    warn.textContent = "";
    combo = [...mods, e.code].join("+");
    draw(keyParts(combo));
  };
  dlg.addEventListener("keydown", onKey, true);
  const r = await openDialog(
    t("Raccourci clavier"),
    [el("p", { text }), keys, warn],
    [
      { label: t("Enregistrer"), value: "ok", primary: true },
      { label: t("Effacer"), value: "clear" },
      { label: CANCEL, value: "cancel" },
    ],
  );
  dlg.removeEventListener("keydown", onKey, true);
  if (r === "ok" && combo !== current) return combo;
  if (r === "clear" && current) return null;
}
