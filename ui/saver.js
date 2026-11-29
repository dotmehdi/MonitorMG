"use strict";
// Économiseur plein écran, lancé par Windows (MonitorMG.scr /s) ou par l'aperçu : une
// fenêtre par écran. Il anime l'économiseur choisi (window.SAVER, posé par MonitorMG) et
// quitte au premier clic, à la première touche ou dès que la souris bouge vraiment.
const { invoke } = window.__TAURI__.core;
const cfg = window.SAVER ?? { id: "logo", options: {} };
const quit = () => invoke("saver_exit").catch(() => {});

// Windows envoie souvent un mouvement de souris à l'ouverture : quelques pixels sont tolérés.
let origin = null;
addEventListener("mousemove", (e) => {
  if (!origin) origin = [e.screenX, e.screenY];
  else if (Math.hypot(e.screenX - origin[0], e.screenY - origin[1]) > 8) quit();
});
for (const ev of ["mousedown", "keydown", "wheel", "touchstart"]) addEventListener(ev, quit, { passive: true });
document.addEventListener("contextmenu", (e) => e.preventDefault());

runSaver(document.getElementById("saver"), cfg.id, cfg.options);
