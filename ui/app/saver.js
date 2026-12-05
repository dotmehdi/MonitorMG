"use strict";
// Vue Économiseur d'écran : réglages de Windows et bibliothèque (l'économiseur plein écran est ui/saver.js).
// Chargé avant app.js (index.html) : l'état (S), run(), toast() et les outils partagés
// viennent de app.js et ne servent qu'une fois tout chargé.

// ------------------------------------------------------------ économiseur d'écran

let V = null; // économiseur : réglages de Windows et bibliothèque, lus à l'ouverture de la vue
let saverLoading = null;
let stopPreview = () => {};

function loadSaver() {
  saverLoading ??= invoke("saver_state")
    .then((v) => (V = v))
    .catch((e) => (V = { error: String(e) }))
    .finally(() => {
      saverLoading = null;
      renderSaver();
    });
}

/** Appelle le backend puis relit l'économiseur. */
const saverRun = (cmd, args, ok) => run(cmd, args, ok).then((r) => (loadSaver(), r));

/** Nom d'un choix de la bibliothèque (« builtin:logo »…). */
function saverName(choice) {
  const [kind, id] = [choice.slice(0, choice.indexOf(":")), choice.slice(choice.indexOf(":") + 1)];
  if (kind === "builtin") return t(SAVERS.find((s) => s.id === id)?.name ?? id);
  if (kind === "windows") return V.windows.find((w) => w[0] === id)?.[1] ?? id;
  if (kind === "user") return V.library.find((i) => i.id === id)?.name ?? id;
  return id.split("\\").pop();
}

/** Crédit d'un économiseur ajouté : auteur et site, ou ce qui manque. */
const userCredit = (i) => [i.author && t("Par {0}", i.author), i.url].filter(Boolean).join(" · ") || t("Auteur non précisé : ajoutez-le avec Modifier");

/** Curseur générique d'un réglage : valeur affichée, envoi au fil du glissement. */
function optionSlider(id, opt, value, onInput) {
  const box = el("div", { class: "level" });
  const out = el("output", { class: "level-value" });
  const input = el("input", { id, type: "range", min: opt.min, max: opt.max, step: opt.step ?? 1, value, "aria-label": t(opt.label) });
  const show = (v) => {
    box.style.setProperty("--v", ((v - opt.min) * 100) / (opt.max - opt.min));
    out.textContent = opt.unit === "%" ? `${v}${NNBSP}%` : opt.unit ? `${v} ${opt.unit}` : String(v);
    input.setAttribute("aria-valuetext", out.textContent);
  };
  input.addEventListener("input", () => {
    show(input.valueAsNumber);
    onInput(input.valueAsNumber);
  });
  input.addEventListener("pointerdown", () => {
    sliding = true;
    document.addEventListener("pointerup", () => (sliding = false), { once: true });
  });
  show(value);
  box.append(el("span", { class: "slider" }, input), out);
  return box;
}

/** Réglages et aperçu animé d'un économiseur de MonitorMG, sous sa ligne de la bibliothèque. */
function builtinPanel(s) {
  const stored = { ...(V.options[s.id] ?? {}) };
  const o = saverOptions(s, stored);
  const canvas = el("canvas", { class: "saver-preview", role: "img", "aria-label": t("Aperçu de {0}", t(s.name)) });
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const restart = () => {
    stopPreview();
    stopPreview = runSaver(canvas, s.id, o, { still: reduce });
  };
  const send = latest(
    (opts) => invoke("saver_options", { id: s.id, options: opts }),
    (e) => toast(String(e), "error"),
  );
  const change = (key, v, redraw = true) => {
    o[key] = v;
    // Les réglages enregistrés sont ceux de l'interface ; l'image chargée (`_img`) ne l'est pas.
    const clean = Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith("_")));
    V.options[s.id] = clean;
    send(clean);
    if (key === "image") {
      delete o._img;
      delete o._ready;
    }
    if (redraw) restart();
  };
  const rows = [];
  for (const opt of s.options) {
    if (opt.when && !opt.when(o)) continue;
    const id = `saver-${s.id}-${opt.key}`;
    const label = t(opt.label);
    if (opt.type === "range") rows.push(row(label, null, optionSlider(id, opt, o[opt.key], (v) => change(opt.key, v)), true));
    if (opt.type === "bool") rows.push(el("label", { class: "row" }, el("span", { class: "row-label" }, el("span", { text: label }), opt.hint && el("small", { text: t(opt.hint) })), switchInput(id, o[opt.key], label, (e) => change(opt.key, e.target.checked))));
    if (opt.type === "choice")
      rows.push(
        row(
          label,
          null,
          el(
            "div",
            { class: "segmented", role: "radiogroup", "aria-label": label },
            ...opt.values.map(([v, text]) =>
              el("label", {}, el("input", { type: "radio", name: id, value: v, checked: o[opt.key] === v, onchange: () => (change(opt.key, v, false), renderSaver(true)) }), el("span", { text: t(text) })),
            ),
          ),
        ),
      );
    if (opt.type === "text")
      rows.push(row(label, null, el("input", { id, class: "input", value: o[opt.key], maxlength: "40", "aria-label": label, oninput: (e) => change(opt.key, e.target.value) })));
    if (opt.type === "image")
      rows.push(
        row(
          label,
          o.image ? t("Image choisie, gardée dans les réglages de MonitorMG") : t("PNG, JPEG, SVG, WebP ou GIF, 300 Ko au plus"),
          el(
            "span",
            { class: "range-inputs" },
            el("button", { id, class: "btn", onclick: () => pickImage((url) => (change("image", url, false), renderSaver(true))) }, o.image ? t("Changer…") : t("Choisir une image…")),
            o.image && el("button", { class: "btn", onclick: () => (change("image", "", false), renderSaver(true)) }, t("Retirer")),
          ),
        ),
      );
  }
  const note = s.note && el("p", { class: "hint", text: t(s.note) });
  queueMicrotask(restart);
  return el("div", { class: "saver-panel" }, canvas, el("div", { class: "stack" }, ...rows), note);
}

/** Image du logo, lue dans le navigateur et gardée en data URL (300 Ko au plus). */
function pickImage(done) {
  const input = $("#saver-image");
  input.value = "";
  input.onchange = () => {
    const f = input.files[0];
    if (!f) return;
    if (f.size > 300 * 1024) return toast(t("Image trop lourde : 300 Ko au plus"), "error");
    const r = new FileReader();
    r.onload = () => done(String(r.result));
    r.readAsDataURL(f);
  };
  input.click();
}

/** Ajoute un .scr : envoyé brut, son nom dans un en-tête, puis ses crédits à compléter. */
function importSaver() {
  const input = $("#saver-file");
  input.value = "";
  input.onchange = async () => {
    const f = input.files[0];
    if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    try {
      const id = await invoke("saver_import", bytes, { headers: { "x-file": encodeURIComponent(f.name) } });
      await new Promise((r) => (loadSaver(), setTimeout(r, 150)));
      await saverLoading;
      const item = V.library?.find((i) => i.id === id);
      if (item) editSaver(item);
    } catch (e) {
      toast(String(e), "error");
    }
  };
  input.click();
}

/** Nom et crédits d'un économiseur ajouté. */
async function editSaver(item) {
  const field = (id, label, value, extra = {}) => [el("label", { class: "field-label", for: id, text: label }), el("input", { id, class: "input", value, autocomplete: "off", spellcheck: "false", ...extra })];
  const body = [
    el("p", { text: t("Citez son auteur : il apparaîtra sous son nom, dans la bibliothèque.") }),
    ...field("sv-name", t("Nom"), item.name, { maxlength: "60" }),
    ...field("sv-author", t("Auteur"), item.author, { maxlength: "80" }),
    ...field("sv-url", t("Site de l'auteur ou page d'origine"), item.url, { maxlength: "200", placeholder: "https://", type: "url" }),
  ];
  const r = await openDialog(t("Économiseur ajouté"), body, [
    { label: t("Enregistrer"), value: "ok", primary: true },
    { label: CANCEL, value: "cancel" },
  ]);
  if (r === "ok") saverRun("saver_edit", { id: item.id, name: $("#sv-name").value, author: $("#sv-author").value, url: $("#sv-url").value });
}

async function removeSaver(item) {
  const r = await openDialog(t("Retirer « {0} » ?", item.name), [el("p", { text: t("Le fichier copié dans la bibliothèque de MonitorMG est supprimé. L'original, s'il existe encore, n'est pas touché.") })], [
    { label: t("Retirer"), value: "ok", primary: true },
    { label: CANCEL, value: "cancel" },
  ]);
  if (r === "ok") saverRun("saver_remove", { id: item.id }, t("« {0} » retiré de la bibliothèque", item.name));
}

/** Ligne de la bibliothèque : choix, nom, crédit, actions. */
function libraryRow(choice, name, credit, actions) {
  const id = `saver-pick-${choice.replace(/[^\w-]/g, "_")}`;
  return el(
    "div",
    { class: "row saver-item" + (V.current === choice ? " current" : "") },
    el(
      "label",
      { class: "row-label saver-pick", for: id },
      el("input", { id, type: "radio", name: "saver-pick", value: choice, checked: V.current === choice, disabled: V.managed, onchange: () => saverRun("saver_choose", { choice }) }),
      el("span", { class: "saver-text" }, el("span", { text: name }), el("small", { text: credit })),
    ),
    el("span", { class: "saver-actions" }, ...actions.filter(Boolean)),
  );
}

const iconButton = (glyph, label, onclick) => el("button", { class: "icon-btn", title: label, "aria-label": label, onclick }, icon(glyph));

function renderSaver(force = false) {
  const box = $("#saver");
  if (!V) return box.replaceChildren(el("p", { class: "hint", text: t("Lecture des réglages…") }));
  if (V.error) return box.replaceChildren(el("p", { class: "foot-note", text: V.error }));
  // Pas de reconstruction sous un champ en cours de saisie ou un curseur tenu.
  const f = document.activeElement;
  if (!force && (sliding || (f?.closest("#saver") && f.matches("input.input")))) return;
  const print = JSON.stringify(V);
  if (!force && box.dataset.for === print) return;
  box.dataset.for = print;
  const scroll = $("#view-saver .page-body").scrollTop;
  stopPreview();

  const preview = (choice, name) => iconButton("\uE768", t("Aperçu de {0}", name), () => run("saver_preview", { choice }));
  const settings = (choice, name) => iconButton("\uE713", t("Réglages de {0}", name), () => run("saver_configure", { choice }));
  const builtinRows = SAVERS.flatMap((s) => {
    const choice = `builtin:${s.id}`;
    const line = libraryRow(choice, t(s.name), t(s.credit), [preview(choice, t(s.name))]);
    return V.current === choice ? [line, builtinPanel(s)] : [line];
  });
  const windowsRows = V.windows.map(([file, name]) => {
    const choice = `windows:${file}`;
    return libraryRow(choice, name, t("Fourni avec Windows (Microsoft)"), [preview(choice, name), settings(choice, name)]);
  });
  const userRows = V.library.map((i) => {
    const choice = `user:${i.id}`;
    return libraryRow(choice, i.name, userCredit(i), [
      preview(choice, i.name),
      settings(choice, i.name),
      iconButton("\uE70F", t("Modifier {0}", i.name), () => editSaver(i)),
      iconButton("\uE74D", t("Retirer {0}", i.name), () => removeSaver(i)),
    ]);
  });
  const other = V.current.startsWith("other:") && el("p", { class: "hint", text: t("Windows utilise un autre économiseur, hors de la bibliothèque : {0}", saverName(V.current)) });
  const timeouts = [...new Set([...TIMEOUTS.filter((s) => s !== 0), V.timeout])].filter((s) => s >= 60).sort((a, b) => a - b);
  const when = V.active ? t("{0}, après {1} sans activité", saverName(V.current), durationText(V.timeout)) : t("Aucun économiseur ne se lance");

  box.replaceChildren(
    ...[
      el("h2", { class: "group-title", text: t("Réglages de Windows") }),
      el(
        "div",
        { class: "stack" },
        el(
          "label",
          { class: "row" },
          el("span", { class: "row-label" }, el("span", { text: t("Économiseur d'écran") }), el("small", { text: when })),
          switchInput("saver-on", V.active, t("Économiseur d'écran"), (e) => saverRun("saver_active", { on: e.target.checked })),
        ),
        row(
          t("Se lance après"),
          t("Sans clavier ni souris pendant ce temps"),
          el(
            "select",
            { id: "saver-timeout", "aria-label": t("Se lance après"), disabled: V.managed, onchange: (e) => saverRun("saver_timeout", { secs: Number(e.target.value) }) },
            // Aucun délai enregistré dans Windows : rien n'est présenté comme choisi.
            V.timeout < 60 && el("option", { value: "", text: t("Non réglé"), selected: true, disabled: true }),
            ...timeouts.map((s) => el("option", { value: String(s), text: durationText(s), selected: s === V.timeout })),
          ),
        ),
        el(
          "label",
          { class: "row" },
          el("span", { class: "row-label" }, el("span", { text: t("Écran de connexion à la reprise") }), el("small", { text: t("Windows demande votre mot de passe ou votre code PIN en sortant de l'économiseur") })),
          switchInput("saver-secure", V.secure, t("Écran de connexion à la reprise"), (e) => saverRun("saver_secure", { on: e.target.checked })),
        ),
        V.managed && el("p", { class: "foot-note", text: t("Votre organisation impose ces réglages : Windows ignore ceux d'ici.") }),
      ),
      el("h2", { class: "group-title", id: "saver-lib-title", text: t("Bibliothèque") }),
      other,
      el("h3", { class: "saver-sub", text: "MonitorMG" }),
      el("div", { class: "stack" }, ...builtinRows),
      el("h3", { class: "saver-sub", text: "Windows" }),
      el("div", { class: "stack" }, ...windowsRows),
      el("h3", { class: "saver-sub", text: t("Ajoutés") }),
      el(
        "div",
        { class: "stack" },
        ...userRows,
        row(
          t("Ajouter un économiseur"),
          t("Un fichier .scr, copié dans la bibliothèque. C'est un programme : n'ajoutez que ceux d'une source sûre, et citez leur auteur."),
          el("button", { id: "saver-add", class: "btn", onclick: importSaver }, icon("\uE710"), t("Choisir un fichier…")),
        ),
      ),
    ].filter(Boolean),
  );
  $("#view-saver .page-body").scrollTop = scroll;
}

// ------------------------------------------------------------ branchements

$("#saver-windows").addEventListener("click", () => run("windows_settings", { page: "screensaver" }));
$("#saver-show").addEventListener("click", () => V && run("saver_preview", { choice: V.current.startsWith("other:") || !V.current ? `builtin:${V.builtin}` : V.current }));
