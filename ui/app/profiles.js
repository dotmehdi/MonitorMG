"use strict";
// Profils (colonne de gauche) : liste, application, menu, réglages appliqués, déclencheurs.
// Chargé avant app.js (index.html) : l'état (S), run(), toast() et les outils partagés
// viennent de app.js et ne servent qu'une fois tout chargé.

// ------------------------------------------------------------ profils

function renderProfiles() {
  const list = $("#profile-list");
  list.replaceChildren();
  $("#profiles-empty").hidden = S.profiles.length > 0;
  S.profiles.forEach((p, idx) => {
    const n = p.tiles.length;
    const more = el(
      "button",
      {
        id: `more-${p.id}`,
        class: "icon-btn more",
        "aria-label": t("Options du profil {0}", p.name),
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        onclick: (e) => profileMenu(p, idx, e.currentTarget),
      },
      icon(""),
    );
    const li = el(
      "li",
      { class: "profile", "aria-current": p.active ? "true" : null },
      el(
        "button",
        { id: `profile-${p.id}`, class: "p-main", title: t("Appliquer {0}", p.name), onclick: () => applyProfile(p) },
        thumb(p.tiles),
        el(
          "span",
          { class: "p-text" },
          el("span", { class: "p-name", text: p.name }),
          el(
            "span",
            { class: "p-sub" },
            // La vignette montre déjà le nombre d'écrans : la place va au raccourci.
            el("span", { class: p.auto || p.hotkey || triggersText(p) ? "sr-only" : null, text: n > 1 ? t("{0} écrans", n) : t("{0} écran", n) }),
            p.active && el("span", { class: "sr-only", text: t(", affichage actuel") }),
            p.auto && el("span", { class: "i", title: t("Appliqué au branchement de ses écrans"), "aria-label": t("Appliqué au branchement"), text: PLUG }),
            triggersText(p) && el("span", { class: "i", title: triggersText(p), "aria-label": triggersText(p), text: CLOCK }),
            p.hotkey && el("kbd", { title: t("Raccourci clavier : {0}", keyParts(p.hotkey).join("+")), text: keyParts(p.hotkey).join("+") }),
          ),
        ),
      ),
      more,
    );
    li.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      profileMenu(p, idx, more, e);
    });
    list.append(li);
  });
}

function thumb(tiles) {
  const box = el("span", { class: "thumb", "aria-hidden": "true" });
  if (!tiles.length) return box;
  const minX = Math.min(...tiles.map((t) => t.x));
  const minY = Math.min(...tiles.map((t) => t.y));
  const bw = Math.max(...tiles.map((t) => t.x + t.w)) - minX;
  const bh = Math.max(...tiles.map((t) => t.y + t.h)) - minY;
  const k = Math.min(52 / bw, 32 / bh);
  const ox = (52 - bw * k) / 2;
  const oy = (32 - bh * k) / 2;
  for (const t of tiles) {
    const i = el("i", { class: t.primary ? "main" : null });
    // 1 px de retrait : les écrans voisins restent distincts.
    Object.assign(i.style, {
      left: `${ox + (t.x - minX) * k}px`,
      top: `${oy + (t.y - minY) * k}px`,
      width: `${Math.max(3, t.w * k - 1)}px`,
      height: `${Math.max(3, t.h * k - 1)}px`,
    });
    box.append(i);
  }
  return box;
}

function applyProfile(p) {
  run("profile_apply", { id: p.id });
}

function profileMenu(p, idx, anchor, at) {
  const last = S.profiles.length - 1;
  openMenu(anchor, at, [
    { icon: "", label: t("Appliquer"), run: () => applyProfile(p) },
    {
      icon: PLUG,
      label: t("Appliquer au branchement"),
      checked: p.auto,
      run: () => run("profile_auto", { id: p.id, on: !p.auto }, p.auto ? t("Application au branchement retirée") : t("{0} s'appliquera au branchement de ses écrans", p.name)),
    },
    { icon: CLOCK, label: t("Déclencheurs…"), run: () => triggersProfile(p) },
    "-",
    { icon: "", label: t("Renommer…"), run: () => renameProfile(p) },
    { icon: "", label: t("Raccourci clavier…"), hint: p.hotkey ? keyParts(p.hotkey).join("+") : null, run: () => hotkeyProfile(p) },
    { icon: "", label: t("Raccourci sur le bureau"), run: () => run("profile_shortcut", { id: p.id }) },
    { icon: "", label: t("Réglages appliqués…"), run: () => extrasProfile(p) },
    { icon: "", label: t("Remplacer par l'affichage actuel…"), run: () => replaceProfile(p) },
    "-",
    { icon: "", label: t("Monter"), disabled: idx === 0, run: () => run("profile_move", { id: p.id, to: idx - 1 }) },
    { icon: "", label: t("Descendre"), disabled: idx === last, run: () => run("profile_move", { id: p.id, to: idx + 1 }) },
    "-",
    { icon: "", label: t("Supprimer…"), danger: true, run: () => deleteProfile(p) },
  ]);
}

async function saveProfile() {
  const name = await askName(t("Nouveau profil"), "", t("Enregistrer"));
  if (name) run("profile_save", { name });
}

/** Réglages facultatifs d'un profil : désactivés, l'écran garde sa valeur actuelle. */
async function extrasProfile(p) {
  const names = { scale: t("Mise à l'échelle"), hdr: "HDR", brightness: t("Luminosité"), windows: t("Place des fenêtres") };
  const rows = p.extras.map((x) =>
    el(
      "label",
      { class: "row" },
      el("span", { class: "row-label" }, el("span", { text: names[x.id] }), el("small", { text: x.stored ? t("Enregistré : {0}", x.stored) : t("Absent de ce profil") })),
      el("input", {
        type: "checkbox",
        role: "switch",
        class: "switch",
        checked: x.on && !!x.stored,
        disabled: !x.stored,
        onchange: async (e) => {
          try {
            await invoke("profile_include", { id: p.id, setting: x.id, on: e.target.checked });
          } catch (err) {
            e.target.checked = !e.target.checked;
            toast(String(err), "error");
          }
          refreshSoon();
        },
      }),
    ),
  );
  await openDialog(
    t("Réglages appliqués"),
    [
      el("p", { text: t("Désactivez un réglage pour garder sa valeur actuelle quand {0} est appliqué.", p.name) }),
      el("div", { class: "stack" }, ...rows),
      el("p", { class: "dialog-note", text: t("Disposition, activation, résolution, fréquence et orientation sont toujours appliquées.") }),
      el("p", { class: "dialog-note", text: t("Les fenêtres sont celles ouvertes à l'enregistrement du profil ; « Remplacer par l'affichage actuel » les met à jour.") }),
    ],
    [{ label: t("Fermer"), value: "ok", primary: true }],
  );
}

/** « Appliqué chaque jour à 22:00, au lancement de jeu.exe » ; vide sans déclencheur. */
function triggersText(p) {
  const tr = p.triggers ?? {};
  const parts = [
    tr.at != null && t("chaque jour à {0}", clock(tr.at)),
    tr.power === "ac" && t("au passage sur secteur"),
    tr.power === "dc" && t("au passage sur batterie"),
    tr.exe && t("au lancement de {0}", tr.exe),
  ].filter(Boolean);
  return parts.length ? t("Appliqué {0}", parts.join(", ")) : "";
}

/** Déclencheurs d'un profil : il s'applique seul à l'heure dite, au changement d'alimentation ou au lancement d'un programme. */
async function triggersProfile(p) {
  const tr = p.triggers ?? {};
  const at = el("input", { id: "trg-at", class: "input", type: "time", value: tr.at == null ? "" : clock(tr.at), "aria-label": t("Chaque jour à") });
  const power = el(
    "select",
    { id: "trg-power", "aria-label": t("Alimentation") },
    ...[
      ["", t("Jamais")],
      ["ac", t("Au passage sur secteur")],
      ["dc", t("Au passage sur batterie")],
    ].map(([value, text]) => el("option", { value, selected: (tr.power ?? "") === value, text })),
  );
  const exe = el("input", { id: "trg-exe", class: "input", value: tr.exe ?? "", placeholder: t("jeu.exe"), maxlength: 80, autocomplete: "off", spellcheck: "false", "aria-label": t("Au lancement de") });
  const r = await openDialog(
    t("Déclencheurs de {0}", p.name),
    [
      el("p", { text: t("Le profil s'applique seul quand l'un de ces événements se produit.") }),
      el(
        "div",
        { class: "stack triggers" },
        row(t("Chaque jour à"), t("Vide : jamais"), at),
        row(t("Alimentation"), t("Sur un portable"), power),
        row(t("Au lancement de"), t("Nom du programme"), exe),
      ),
      el("p", { class: "dialog-note", text: t("L'application au branchement des écrans se règle dans le menu du profil.") }),
    ],
    [
      { label: t("Enregistrer"), value: "ok", primary: true },
      { label: CANCEL, value: "cancel" },
    ],
  );
  if (r === "ok") run("profile_triggers", { id: p.id, triggers: { at: minutes(at.value), power: power.value || null, exe: exe.value.trim() } });
}

async function renameProfile(p) {
  const name = await askName(t("Renommer le profil"), p.name, t("Renommer"));
  if (name && name !== p.name) run("profile_rename", { id: p.id, name });
}

/** Écrase le profil : rien ne permet de revenir à l'ancien contenu, on demande d'abord. */
async function replaceProfile(p) {
  const r = await openDialog(
    t("Remplacer {0} ?", p.name),
    [el("p", { text: t("Le profil prendra la disposition et les réglages actuels. Son contenu actuel sera perdu.") })],
    [
      { label: t("Remplacer"), value: "ok", primary: true },
      { label: CANCEL, value: "cancel" },
    ],
  );
  if (r === "ok") run("profile_update", { id: p.id });
}

async function deleteProfile(p) {
  const r = await openDialog(
    t("Supprimer {0} ?", p.name),
    [el("p", { text: t("Son raccourci clavier et ses raccourcis sur le bureau ne fonctionneront plus.") })],
    [
      { label: t("Supprimer"), value: "ok", primary: true },
      { label: CANCEL, value: "cancel" },
    ],
  );
  if (r === "ok") run("profile_delete", { id: p.id });
}

// ------------------------------------------------------------ branchements

$("#add-profile").addEventListener("click", saveProfile);
$("#add-profile-empty").addEventListener("click", saveProfile);
