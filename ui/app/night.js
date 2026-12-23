"use strict";
// Vue Éclairage nocturne : l'éclairage nocturne de Windows lui-même.
// Chargé avant app.js (index.html) : l'état (S), run(), toast() et les outils partagés
// viennent de app.js et ne servent qu'une fois tout chargé.

// ------------------------------------------------------------ éclairage nocturne

/** Curseur d'intensité : envoyé au fil du glissement, sans reconstruction sous le pointeur. */
function nightSlider(n) {
  const box = el("div", { class: "level" });
  const out = el("output", { class: "level-value" });
  const input = el("input", { id: "night-level", type: "range", min: 0, max: 100, step: 1, value: n.strength, "aria-label": t("Intensité") });
  const show = (v) => {
    box.style.setProperty("--v", v);
    out.textContent = `${v}${NNBSP}%`;
    input.setAttribute("aria-valuetext", out.textContent);
  };
  const send = latest(
    async (pct) => {
      await invoke("night_strength", { pct });
      S.night.strength = pct;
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
  input.addEventListener("pointerdown", () => {
    sliding = true;
    document.addEventListener("pointerup", () => (sliding = false), { once: true });
  });
  show(n.strength);
  box.append(el("span", { class: "slider" }, input), out);
  return box;
}

/** Page Éclairage nocturne : état, intensité, planification, place dans le panneau. */
function renderNight() {
  const box = $("#night");
  // Pas de reconstruction sous une heure en cours de saisie, ni sans changement.
  const f = document.activeElement;
  if (f?.closest("#night") && f.matches("input[type=time]")) return;
  const n = S.night;
  const print = JSON.stringify([n, S.panel.night]);
  if (box.dataset.for === print) return;
  box.dataset.for = print;
  if (!n) {
    box.replaceChildren(
      el(
        "div",
        { class: "stack" },
        row(
          t("Aucun réglage enregistré"),
          t("Windows n'a encore enregistré aucun réglage d'éclairage nocturne sur ce PC. Ouvrez-le une fois dans les paramètres de Windows, puis revenez ici."),
          el("button", { class: "btn", onclick: () => run("windows_settings", { page: "nightlight" }) }, t("Ouvrir les paramètres")),
        ),
      ),
    );
    return;
  }
  const sched = (patch) => run("night_schedule", { on: n.schedule, sun: n.sun, start: n.start, end: n.end, ...patch });
  const time = (id, value, label, key) =>
    el("input", {
      id,
      class: "input time",
      type: "time",
      value: clock(value),
      "aria-label": label,
      onchange: (e) => {
        const m = minutes(e.target.value);
        if (m == null || m === value) return void (e.target.value = clock(value));
        sched({ [key]: m });
      },
    });
  const period = el(
    "div",
    { class: "segmented", role: "radiogroup", "aria-label": t("Période") },
    ...[
      [true, t("Du coucher au lever du soleil")],
      [false, t("Heures définies")],
    ].map(([sun, text]) =>
      el("label", {}, el("input", { type: "radio", name: "night-sun", value: String(sun), checked: n.sun === sun, onchange: () => sched({ sun }) }), el("span", { text })),
    ),
  );
  const when = !n.schedule ? t("Windows l'allume et l'éteint chaque jour") : n.sun ? t("Du coucher au lever du soleil") : t("De {0} à {1}", clock(n.start), clock(n.end));
  const rows = [
    el(
      "div",
      { class: "stack" },
      el(
        "label",
        { class: "row" },
        el("span", { class: "row-label" }, el("span", { text: t("Éclairage nocturne") }), el("small", { text: t("Des couleurs plus chaudes, avec moins de lumière bleue, sur tous les écrans") })),
        switchInput("night-on", n.on, t("Éclairage nocturne"), (e) => run("night_on", { on: e.target.checked })),
      ),
      row(t("Intensité"), t("Couleurs plus chaudes vers la droite"), nightSlider(n), true),
    ),
    el("h2", { class: "group-title", text: t("Planification") }),
    el(
      "div",
      { class: "stack" },
      el(
        "label",
        { class: "row" },
        el("span", { class: "row-label" }, el("span", { text: t("Planifier l'éclairage nocturne") }), el("small", { text: when })),
        switchInput("night-schedule", n.schedule, t("Planifier l'éclairage nocturne"), (e) => sched({ on: e.target.checked })),
      ),
      n.schedule && row(t("Période"), null, period),
      n.schedule &&
        !n.sun &&
        row(
          t("Heures"),
          t("Chaque jour, l'éclairage s'allume à la première heure et s'éteint à la seconde"),
          el("span", { class: "range-inputs pair large" }, time("night-start", n.start, t("Allumer à"), "start"), el("span", { text: t("à") }), time("night-end", n.end, t("Éteindre à"), "end")),
        ),
      n.schedule &&
        n.sun &&
        !n.located &&
        el("p", { class: "foot-note", text: t("La localisation de Windows est désactivée : sans elle, Windows ne connaît pas l'heure du coucher du soleil et suit les heures définies.") }),
    ),
    el("h2", { class: "group-title", text: t("Panneau") }),
    el(
      "div",
      { class: "stack" },
      el(
        "label",
        { class: "row" },
        el("span", { class: "row-label" }, el("span", { text: t("Afficher dans le panneau") }), el("small", { text: t("Interrupteur et curseur d'intensité, dans le panneau ouvert d'un clic sur l'icône de notification") })),
        switchInput("night-panel", S.panel.night, t("Afficher dans le panneau"), (e) => savePanel({ night: e.target.checked })),
      ),
    ),
  ];
  box.replaceChildren(...rows.filter(Boolean));
}

// ------------------------------------------------------------ branchements

$("#night-windows").addEventListener("click", () => run("windows_settings", { page: "nightlight" }));
