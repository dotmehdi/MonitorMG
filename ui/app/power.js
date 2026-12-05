"use strict";
// Vue Alimentation : écran et veille, boutons et capot, pour le mode d'alimentation actif.
// Chargé avant app.js (index.html) : l'état (S), run(), toast() et les outils partagés
// viennent de app.js et ne servent qu'une fois tout chargé.

// ------------------------------------------------------------ alimentation

let P = null; // réglages d'alimentation, lus à l'ouverture de la vue et après chaque changement
let powerLoading = null;

/** Relit les réglages d'alimentation de Windows ; une lecture à la fois. */
function loadPower() {
  powerLoading ??= invoke("power_state")
    .then((p) => (P = p))
    .catch((e) => (P = { error: String(e) }))
    .finally(() => {
      powerLoading = null;
      renderPower();
    });
}

/** Délais proposés par Windows, en secondes ; 0 : jamais. */
const TIMEOUTS = [60, 120, 180, 300, 600, 900, 1200, 1500, 1800, 2700, 3600, 7200, 10800, 14400, 18000, 0];

/** « 10 minutes », « 2 heures », « Jamais », comme les listes de Windows. */
function durationText(s) {
  // 0x7FFFFFFF : « jamais » écrit autrement par certains constructeurs.
  if (s === 0 || s >= 0x7fffffff) return t("Jamais");
  if (s % 3600 === 0) return s === 3600 ? t("1 heure") : t("{0} heures", s / 3600);
  if (s % 60 === 0) return s === 60 ? t("1 minute") : t("{0} minutes", s / 60);
  return t("{0} secondes", s);
}

const ACTIONS_POWER = [
  [0, "Ne rien faire"],
  [1, "Mettre en veille"],
  [2, "Mettre en veille prolongée"],
  [3, "Arrêter"],
  [4, "Éteindre l'écran"],
];

/** Liste d'un réglage : délais, ou actions possibles ; la valeur actuelle y figure toujours. */
function powerSelect(id, dc, label) {
  const [ac, dcValue] = P.values[id];
  const current = dc ? dcValue : ac;
  const timeout = ["display", "sleep", "hibernate"].includes(id);
  let opts;
  if (timeout) {
    const shown = current >= 0x7fffffff ? 0 : current;
    opts = [...new Set([...TIMEOUTS.filter((s) => s !== 0), shown].filter((s) => s !== 0))].sort((a, b) => a - b).concat(0).map((s) => [s, durationText(s)]);
  } else {
    const allowed = (v) => v === current || (v !== 1 || P.can_sleep) && (v !== 2 || P.can_hibernate) && (v !== 4 || id !== "lid");
    opts = ACTIONS_POWER.filter(([v]) => allowed(v)).map(([v, text]) => [v, t(text)]);
  }
  const value = timeout && current >= 0x7fffffff ? 0 : current;
  return el(
    "select",
    {
      id: `power-${id}-${dc ? "dc" : "ac"}`,
      "aria-label": P.battery ? t("{0}, {1}", label, dc ? t("sur batterie") : t("sur secteur")) : label,
      onchange: (e) => run("power_set", { id, dc, value: Number(e.target.value) }).then(loadPower),
    },
    ...opts.map(([v, text]) => el("option", { value: String(v), text, selected: v === value })),
  );
}

/** Rangée d'un réglage : sur batterie puis sur secteur, ou seulement sur secteur sans batterie. */
function powerRow(id, label, hint) {
  if (!P.values[id]) return null;
  const pair = P.battery ? [powerSelect(id, true, label), powerSelect(id, false, label)] : [powerSelect(id, false, label)];
  return row(label, hint, el("span", { class: "power-pair" }, ...pair));
}

/** En-tête des deux colonnes, aligné sur les listes. */
const powerColumns = () => P.battery && el("div", { class: "power-cols", "aria-hidden": "true" }, el("span", { text: t("Sur batterie") }), el("span", { text: t("Sur secteur") }));

function renderPower() {
  const box = $("#power");
  if (!P) return box.replaceChildren(el("p", { class: "hint", text: t("Lecture des réglages…") }));
  if (P.error) return box.replaceChildren(el("p", { class: "foot-note", text: P.error }));
  // Veille indisponible et jamais réglée : la rangée ne servirait à rien.
  const sleepRow = (P.can_sleep || P.values.sleep?.some((v) => v !== 0)) && powerRow("sleep", t("Mettre en veille après"), null);
  const buttons = [
    P.lid && powerRow("lid", t("Fermeture du capot"), null),
    P.button && powerRow("button", t("Bouton d'alimentation"), null),
    P.sleep_button && powerRow("sleep_button", t("Bouton de mise en veille"), null),
  ].filter(Boolean);
  box.replaceChildren(
    ...[
      el("h2", { class: "group-title", text: t("Écran et veille") }),
      el(
        "div",
        { class: "stack" },
        powerColumns(),
        powerRow("display", t("Éteindre l'écran après"), null),
        sleepRow,
        P.can_hibernate && powerRow("hibernate", t("Mettre en veille prolongée après"), null),
      ),
      !P.can_sleep && el("p", { class: "hint", text: t("La mise en veille n'est pas disponible sur ce PC, par exemple parce que l'hyperviseur de Windows est actif. La veille prolongée reste possible.") }),
      buttons.length && el("h2", { class: "group-title", text: t("Boutons et capot") }),
      buttons.length && el("div", { class: "stack" }, powerColumns(), ...buttons),
      el("p", { class: "hint", text: t("Mode d'alimentation actif : {0}. Windows applique chaque changement aussitôt.", P.plan || "?") }),
    ].filter(Boolean),
  );
}

// ------------------------------------------------------------ branchements

$("#power-windows").addEventListener("click", () => run("windows_settings", { page: "power" }));
