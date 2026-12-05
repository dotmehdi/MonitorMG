"use strict";
// Rapport de diagnostic, à coller dans un signalement : version, Windows, cartes graphiques,
// écrans, réglages utiles au diagnostic et dernières entrées du journal. Ni numéro de série
// ni chemin de fichier. Fonctions pures, testées par tests/ui.test.mjs.

const REPORT_ENTRIES = 40;

/** Date et heure locales, « 2026-12-05 10:31 », lisibles dans toutes les langues. */
function stamp(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Luminosité d'un écran et la voie qui la règle : c'est là que les écrans diffèrent le plus. */
function brightnessText(m, sc, vcp) {
  const pct = `${m.brightness}${NNBSP}%`;
  if (m.soft) return t("luminosité logicielle {0}", pct) + (sc.blocked ? t(" (DDC/CI bloqué)") : "");
  if (sc.blocked) return t("DDC/CI bloqué");
  if (m.brightness == null) return m.internal ? t("luminosité sans réponse (WMI)") : t("luminosité sans réponse (DDC/CI)");
  if (m.internal) return t("luminosité {0} par WMI", pct);
  const code = `0x${(vcp ?? 0x10).toString(16).toUpperCase().padStart(2, "0")}`;
  const caps = Object.keys(sc.caps ?? {}).length;
  return caps ? t("luminosité {0} par DDC/CI (code {1}, {2} codes annoncés)", pct, code, caps) : t("luminosité {0} par DDC/CI (code {1})", pct, code);
}

/** Une ligne par écran, numéroté comme dans la fenêtre. `model` : identifiant PnP de son EDID. */
function screenLine(m, i, sc, model, vcp) {
  const head = [`${i + 1}. ${m.name}${model ? ` (${model})` : ""}`, m.connector];
  if (m.primary) head.push(t("principal"));
  if (!m.active) return t("{0} : {1}", head.join(", "), t("désactivé"));
  const parts = [`${m.w} × ${m.h}`, `${m.hz} Hz`];
  if (m.mirror_of) parts.push(t("dupliqué"));
  if (m.rotation) parts.push(t("rotation {0}°", m.rotation));
  if (m.scale) parts.push(t("échelle {0}", `${m.scale.current}${NNBSP}%`));
  if (m.hdr != null) parts.push(m.hdr ? t("HDR activé") : t("HDR désactivé"));
  parts.push(brightnessText(m, sc, vcp));
  return t("{0} : {1}", head.join(", "), parts.join(", "));
}

/**
 * Texte du rapport. `v` : l'état de la fenêtre (`state`) ; `facts` : la commande `diagnostic`
 * (Windows, cartes graphiques, modèles) ; `entries` : le journal, du plus récent au plus ancien.
 */
function diagnosticReport(v, facts, entries) {
  const yes = (b) => (b ? t("oui") : t("non"));
  const triggered = (p) => p.triggers && (p.triggers.at != null || p.triggers.power != null || p.triggers.exe);
  const level = { ok: t("Réussi"), warn: t("Avertissement"), error: t("Échec"), info: t("Info") };
  const lines = [
    `MonitorMG ${v.version}${v.portable ? t(", édition portable") : ""}`,
    `${facts.windows}, ${t("interface en français")}`,
    t("Cartes graphiques : {0}", facts.adapters.join(", ") || t("inconnues")),
    "",
    t("Écrans"),
    ...v.monitors.map((m, i) => screenLine(m, i, v.screens?.[m.key] ?? {}, facts.models?.[m.key], v.screens?.[m.key]?.vcp ?? v.auto_vcp?.[m.key])),
    "",
    t("Profils : {0} (automatiques : {1}, avec déclencheurs : {2})", v.profiles.length, v.profiles.filter((p) => p.auto).length, v.profiles.filter(triggered).length),
    t("Luminosité selon l'heure : {0}", yes(v.schedule?.on)),
  ];
  if (v.night) lines.push(t("Éclairage nocturne : {0}", v.night.on ? t("allumé, {0}", `${v.night.strength}${NNBSP}%`) : t("éteint")));
  lines.push(t("Vérification des mises à jour : {0}", yes(v.updates)), "");
  const recent = entries.slice(0, REPORT_ENTRIES).reverse();
  lines.push(recent.length ? t("Journal, {0} dernières entrées", recent.length) : t("Journal vide"));
  for (const e of recent) lines.push(`${stamp(e.at)} · ${level[e.level] ?? e.level} · ${e.source} · ${e.text}`);
  return lines.join("\n");
}
