"use strict";
// Vue Paramètres : lancement, icône, confirmation, raccourcis, données et rapport de diagnostic, mises à jour, luminosité selon l'heure.
// Chargé avant app.js (index.html) : l'état (S), run(), toast() et les outils partagés
// viennent de app.js et ne servent qu'une fois tout chargé.

// ------------------------------------------------------------ paramètres

/** Copie le rapport de diagnostic (ui/report.js) : l'état affiché, ce que seul le backend sait, le journal. */
async function copyReport() {
  try {
    const [facts, entries] = await Promise.all([invoke("diagnostic"), invoke("activity")]);
    await navigator.clipboard.writeText(diagnosticReport(S, facts, entries));
    toast(t("Rapport copié : collez-le dans votre signalement"));
  } catch {
    toast(t("Impossible de copier le rapport"), "error");
  }
}

const TRAY_ICONS = [
  ["ecrans", "Écrans"],
  ["moniteur", "Moniteur"],
  ["double", "Double écran"],
  ["luminosite", "Luminosité"],
  ["pastille", "Logo"],
];

/** Aperçu de chaque icône sur une barre des tâches de la couleur de celle de Windows. */
function renderTrayIcons() {
  const box = $("#tray-icons");
  if (box.dataset.for === `${S.tray_icon}|${S.taskbar_light}`) return; // inchangé : on garde le focus
  box.dataset.for = `${S.tray_icon}|${S.taskbar_light}`;
  box.replaceChildren(
    ...TRAY_ICONS.map(([id, label]) => {
      const glyph =
        id === "pastille"
          ? el("img", { class: "glyph-img", src: `tray/${id}.svg`, alt: "" })
          : el("span", { class: "glyph", "aria-hidden": "true" });
      if (id !== "pastille") glyph.style.setProperty("--glyph", `url(tray/${id}.svg)`);
      return el(
        "label",
        { class: "icon-choice" },
        el("input", {
          type: "radio",
          name: "tray-icon",
          value: id,
          checked: id === S.tray_icon,
          onchange: () => run("set_tray_icon", { name: id }),
        }),
        el("span", { class: "taskbar-swatch" + (S.taskbar_light ? " light" : "") }, glyph),
        el("span", { class: "icon-name", text: t(label) }),
      );
    }),
  );
}

function renderSettings() {
  $("#autostart").checked = S.autostart;
  $("#confirm-on").checked = S.confirm.on;
  $("#confirm-secs").value = String(S.confirm.secs);
  $("#confirm-delay").hidden = !S.confirm.on;
  $("#confirm-off").hidden = S.confirm.on;
  $("#data-dir").textContent = S.data_dir;
  $("#about-version").textContent = `Version ${S.version}${S.portable ? t(", édition portable") : ""}`;
  renderTrayIcons();
  renderSchedule();
  $("#updates-on").checked = S.updates;
  renderUpdates();
  for (const [id, combo, what] of [
    ["#off-hotkey", S.off_hotkey, t("éteindre les écrans")],
    ["#up-hotkey", S.up_hotkey, t("monter la luminosité")],
    ["#down-hotkey", S.down_hotkey, t("baisser la luminosité")],
    ["#night-hotkey", S.night_hotkey, t("basculer l'éclairage nocturne")],
  ]) {
    const keys = combo ? keyParts(combo) : null;
    $(id).replaceChildren(...(keys ? spaced(keys.map((k) => el("kbd", { text: k }))) : [t("Choisir…")]));
    $(id).setAttribute("aria-label", keys ? t("Raccourci pour {0} : {1}", what, keys.join(" ")) : t("Choisir un raccourci pour {0}", what));
  }
  for (const o of document.querySelectorAll("#step option, #id-lit option[value]:not([value='']), #id-dim option")) o.textContent = `${o.value}${NNBSP}%`;
  $("#id-lit").value = S.identify.lit == null ? "" : String(S.identify.lit);
  $("#id-dim").value = String(S.identify.dim);
  $("#step").value = String(S.panel.step);
  $("#osd-on").checked = S.panel.osd;
  // Une valeur réglée à la main dans le fichier reste visible, même hors de la liste.
  const wait = String(S.advanced.wmi_wait);
  if (![...$("#wmi-wait").options].some((o) => o.value === wait)) $("#wmi-wait").append(el("option", { value: wait, text: `${wait} s` }));
  $("#wmi-wait").value = wait;
  const rows = [
    ...S.profiles.filter((p) => p.hotkey).map((p) => [t("Appliquer {0}, partout dans Windows", p.name), keyParts(p.hotkey)]),
    ...(S.night_hotkey ? [[t("Basculer l'éclairage nocturne, partout dans Windows"), keyParts(S.night_hotkey)]] : []),
    ...S.monitors.filter((m) => S.screens[m.key]?.input_hotkey).map((m) => [t("Basculer l'entrée de {0}, partout dans Windows", m.name), keyParts(S.screens[m.key].input_hotkey)]),
    [t("Enregistrer l'affichage actuel"), ["Ctrl", "S"]],
    [t("Annuler la dernière modification"), ["Ctrl", "Z"]],
    [t("Identifier les écrans"), ["Ctrl", "I"]],
    [t("Appliquer le profil 1 à 9"), ["Ctrl", "1…9"]],
    [t("Choisir l'écran 1 à 9"), ["1…9"]],
    [t("Déplacer l'écran sélectionné"), ["←", "↑", "→", "↓"]],
    [t("Relire les écrans"), ["F5"]],
  ];
  $("#shortcuts").replaceChildren(...rows.flatMap(([label, keys]) => [el("dt", { text: label }), el("dd", {}, ...keys.map((k) => el("kbd", { text: k })))]));
}

// ------------------------------------------------------------ mises à jour

let upToDate = false; // une vérification vient de ne rien trouver de plus récent

/** Mises à jour : réglages, puis où en est la version trouvée et l'action suivante. */
function renderUpdates() {
  const a = S.auto_update;
  for (const r of document.querySelectorAll("[data-installed]")) r.hidden = S.portable;
  $("#auto-download").checked = a.download;
  $("#auto-install").checked = a.install;
  $("#auto-silent").checked = a.silent;
  $("#auto-keep").checked = a.keep_data;
  $("#auto-keep-off").hidden = S.portable || a.keep_data;
  const step = S.update ? S.update_step : null;
  $("#update-status").textContent = !S.update
    ? t("Version {0}", S.version)
    : ({
        download: t("Téléchargement de MonitorMG {0}…", S.update),
        ready: t("MonitorMG {0} est prêt à installer", S.update),
        install: t("Installation de MonitorMG {0}…", S.update),
      }[step] ?? t("MonitorMG {0} est disponible", S.update));
  $("#update-hint").textContent =
    step === "ready" ? t("Vérifié par son empreinte SHA-256") : S.update ? t("Vous utilisez la version {0}", S.version) : upToDate ? t("MonitorMG est à jour") : "";
  $("#update-check").hidden = !!S.update;
  $("#update-download").hidden = !S.update || S.portable || step != null;
  $("#update-install").hidden = step !== "ready";
  // L'édition portable se met à jour depuis la page de la version : c'est son action principale.
  $("#update-open").hidden = !S.update;
  $("#update-open").classList.toggle("primary", S.portable);
}

// ------------------------------------------------------------ luminosité selon l'heure

const SCHEDULE_MAX = 12; // comme Schedule::MAX_STEPS côté backend

const saveSchedule = (patch) => run("set_schedule", { schedule: { ...S.schedule, ...patch } });

/** Étape de la planification : heure, luminosité, retrait. Repérée par son heure, unique. */
function stepRow([min, pct]) {
  const edit = (change) => saveSchedule({ steps: S.schedule.steps.map((s) => (s[0] === min ? change(s) : s)) });
  const time = el("input", {
    id: `sched-t-${min}`,
    class: "input time",
    type: "time",
    value: clock(min),
    "aria-label": t("Heure de l'étape"),
    onchange: (e) => {
      const m = minutes(e.target.value);
      if (m == null || m === min) return void (e.target.value = clock(min));
      if (S.schedule.steps.some((s) => s[0] === m)) {
        toast(t("Une étape existe déjà à cette heure"), "error");
        e.target.value = clock(min);
        return;
      }
      edit((s) => [m, s[1]]);
    },
  });
  const level = el("input", {
    id: `sched-p-${min}`,
    class: "input num",
    type: "number",
    min: 0,
    max: 100,
    value: pct,
    "aria-label": t("Luminosité de l'étape, en %"),
    onchange: (e) => edit((s) => [s[0], clamp(Math.round(Number(e.target.value) || 0), 0, 100)]),
  });
  const remove = el(
    "button",
    { class: "icon-btn", title: t("Retirer l'étape"), "aria-label": t("Retirer l'étape de {0}", clock(min)), onclick: () => saveSchedule({ steps: S.schedule.steps.filter((s) => s[0] !== min) }) },
    icon("\uE711"),
  );
  return el("div", { class: "row" }, el("div", { class: "row-label" }, time), el("div", { class: "range-inputs" }, level, el("span", { text: "%" }), remove));
}

function addStep() {
  const steps = S.schedule.steps;
  // Deux heures après la dernière étape, à la même luminosité : il reste à l'ajuster.
  let min = steps.length ? (steps.at(-1)[0] + 120) % 1440 : 8 * 60;
  while (steps.some((s) => s[0] === min)) min = (min + 30) % 1440;
  saveSchedule({ steps: [...steps, [min, steps.at(-1)?.[1] ?? 80]] });
}

function renderSchedule() {
  const box = $("#sched");
  // Pas de reconstruction sous un champ en cours de saisie, ni sans changement.
  const f = document.activeElement;
  if (f?.closest("#sched") && f.matches("input:not([type=checkbox])")) return;
  const print = JSON.stringify(S.schedule);
  if (box.dataset.for === print) return;
  box.dataset.for = print;
  const { on, smooth, steps } = S.schedule;
  const rows = [
    el(
      "label",
      { class: "row" },
      el("span", { class: "row-label" }, el("span", { text: t("Régler la luminosité selon l'heure") }), el("small", { text: t("Tous les écrans réglables, chacun dans sa plage") })),
      switchInput("sched-on", on, t("Régler la luminosité selon l'heure"), (e) => saveSchedule({ on: e.target.checked })),
    ),
  ];
  if (on) {
    rows.push(
      fold(
        "steps",
        t("Étapes"),
        steps.map((s) => clock(s[0])).join(", ") || t("Ajoutez une heure et sa luminosité"),
        el(
          "div",
          { class: "row-group" },
          ...steps.map(stepRow),
          row(
            t("Nouvelle étape"),
            t("Chaque jour, à l'heure dite"),
            el("button", { id: "sched-add", class: "btn", "aria-label": t("Ajouter une étape"), disabled: steps.length >= SCHEDULE_MAX, onclick: addStep }, icon("\uE710"), t("Ajouter")),
          ),
        ),
        true,
      ),
      el(
        "label",
        { class: "row" },
        el(
          "span",
          { class: "row-label" },
          el("span", { text: t("Transition douce") }),
          el("small", { text: smooth ? t("La luminosité glisse d'une étape à la suivante, minute après minute") : t("La luminosité change d'un coup à chaque étape") }),
        ),
        switchInput("sched-smooth", smooth, t("Transition douce"), (e) => saveSchedule({ smooth: e.target.checked })),
      ),
      el("p", { class: "hint", text: t("Un réglage manuel reste en place jusqu'à l'étape suivante. Les réglages DDC/CI qui suivent la luminosité suivent aussi l'heure.") }),
    );
  }
  box.replaceChildren(...rows);
}

// ------------------------------------------------------------ branchements

$("#open-data").addEventListener("click", () => run("open_data_dir"));
$("#copy-report").addEventListener("click", copyReport);
$("#open-issues").addEventListener("click", () => run("open_issues"));
$("#off-hotkey").addEventListener("click", () => hotkeyAction("@off"));
$("#up-hotkey").addEventListener("click", () => hotkeyAction("@up"));
$("#down-hotkey").addEventListener("click", () => hotkeyAction("@down"));
$("#night-hotkey").addEventListener("click", () => hotkeyAction("@night"));
$("#step").addEventListener("change", (e) => savePanel({ step: Number(e.target.value) }));
$("#osd-on").addEventListener("change", (e) => savePanel({ osd: e.target.checked }));
$("#sched").addEventListener("focusout", () => setTimeout(() => S && renderSchedule(), 0));
$("#updates-on").addEventListener("change", (e) =>
  run("set_updates", { on: e.target.checked }, e.target.checked ? t("Les mises à jour seront vérifiées une fois par jour") : t("Vérification des mises à jour désactivée")),
);
$("#update-check").addEventListener("click", async () => {
  const found = await run("check_update", {}, (v) => (v ? t("MonitorMG {0} est disponible", v) : t("MonitorMG est à jour")));
  if (found !== undefined) upToDate = !found;
});
$("#update-open").addEventListener("click", () => run("open_releases"));
$("#update-download").addEventListener("click", () => run("download_update", {}, t("Nouvelle version téléchargée et vérifiée")));
$("#update-install").addEventListener("click", () => run("install_update"));
const saveAutoUpdate = () =>
  run("set_auto_update", {
    auto: { download: $("#auto-download").checked, install: $("#auto-install").checked, silent: $("#auto-silent").checked, keep_data: $("#auto-keep").checked },
  });
for (const id of ["#auto-download", "#auto-install", "#auto-silent", "#auto-keep"]) $(id).addEventListener("change", saveAutoUpdate);
$("#autostart").addEventListener("change", (e) => run("set_autostart", { on: e.target.checked }, e.target.checked ? t("MonitorMG se lancera avec Windows") : t("Lancement avec Windows désactivé")));
const saveConfirm = () => run("set_confirm", { on: $("#confirm-on").checked, secs: Number($("#confirm-secs").value) });
$("#confirm-on").addEventListener("change", saveConfirm);
$("#confirm-secs").addEventListener("change", saveConfirm);
const saveIdentify = () => run("set_identify", { lit: $("#id-lit").value === "" ? null : Number($("#id-lit").value), dim: Number($("#id-dim").value) });
$("#id-lit").addEventListener("change", saveIdentify);
$("#id-dim").addEventListener("change", saveIdentify);
$("#wmi-wait").addEventListener("change", (e) => run("set_advanced", { advanced: { ...S.advanced, wmi_wait: Number(e.target.value) } }));
