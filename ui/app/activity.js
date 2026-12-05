"use strict";
// Vue Activité : historique des changements, annulation, notification des événements.
// Chargé avant app.js (index.html) : l'état (S), run(), toast() et les outils partagés
// viennent de app.js et ne servent qu'une fois tout chargé.

// ------------------------------------------------------------ activité

async function loadActivity() {
  try {
    ACT = await invoke("activity");
  } catch {
    ACT = [];
  }
  renderActivity();
}

function dayLabel(ms) {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return t("Aujourd'hui");
  if (d.toDateString() === yesterday.toDateString()) return t("Hier");
  return d.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long" });
}

function renderActivity() {
  const box = $("#activity-list");
  $("#undo-btn").disabled = !S?.undo;
  // Libellé court ; ce qui sera annulé s'affiche au survol.
  $("#undo-btn").title = S?.undo ? `${t("Annuler : {0}", S.undo)} (Ctrl+Z)` : t("Annuler la dernière modification (Ctrl+Z)");
  const items = (ACT ?? []).filter((a) => a.level !== "info");
  if (!items.length) {
    box.replaceChildren(el("p", { class: "page-empty", text: t("Aucune activité pour l'instant. Chaque changement d'affichage apparaîtra ici, d'où qu'il vienne.") }));
    return;
  }
  const days = new Map();
  for (const a of items) {
    const d = dayLabel(a.at);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(a);
  }
  box.replaceChildren(
    ...[...days].flatMap(([d, list]) => [
      el("h2", { class: "day", text: d }),
      el(
        "ul",
        { class: "events" },
        ...list.map((a) =>
          el(
            "li",
            { class: `event ${a.level}` },
            el("time", { datetime: new Date(a.at).toISOString(), text: new Date(a.at).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }) }),
            el("span", { class: "i", "aria-label": { ok: t("Réussi"), warn: t("Avertissement"), error: t("Échec") }[a.level], text: GLYPH[a.level] }),
            el("span", { text: a.text }),
            el("span", { class: "event-source", text: a.source }),
          ),
        ),
      ),
    ]),
  );
}

function onActivity(a) {
  ACT?.unshift(a);
  if (VIEW === "activity") refreshSoon();
  else if (a.level === "warn" || a.level === "error") {
    const dot = $("#activity-dot");
    dot.hidden = false;
    dot.classList.toggle("error", a.level === "error" || dot.classList.contains("error"));
  }
  // Les erreurs de la fenêtre reviennent déjà par la commande elle-même.
  if (a.level === "info" || (a.level === "error" && a.source === t("Fenêtre"))) return;
  toast(a.text, a.level, a.undo ? { label: t("Annuler"), run: () => run("undo") } : null);
}

// ------------------------------------------------------------ branchements

$("#undo-btn").addEventListener("click", () => run("undo"));
