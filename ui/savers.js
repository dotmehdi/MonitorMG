"use strict";
// Économiseurs d'écran de MonitorMG, dessinés dans un canevas : plein écran (saver.html,
// lancé par Windows via MonitorMG.scr) et en aperçu dans la page Économiseur d'écran.
// Chacun déclare ses réglages (l'interface en tire ses commandes) et `start(ctx, o, w, h)`,
// qui prépare son état et renvoie `frame(dt, w, h)`, appelé à chaque image (dt en secondes,
// w et h en pixels CSS). Ce sont des recréations, écrites ici : aucun code ni aucune image
// des originaux. Les noms et crédits passent par t() (i18n.js).

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** Teinte vive, au moins 60° plus loin que la précédente. */
function nextHue(prev) {
  let h;
  do h = Math.floor(rand(0, 360));
  while (prev != null && Math.abs(((h - prev + 540) % 360) - 180) < 60);
  return h;
}

/** Logo redessiné, en blanc sur un canevas à part (teinté ensuite). */
function logoCanvas(o, height) {
  const c = document.createElement("canvas");
  const g = c.getContext("2d");
  const font = (weight, size, italic = "") => `${italic} ${weight} ${size}px "Segoe UI Variable Display", "Segoe UI", sans-serif`;
  if (o.logo === "image" && o.image) {
    // Image chargée d'avance par `start` (o._img).
    const img = o._img;
    const ratio = img && img.naturalWidth ? img.naturalWidth / img.naturalHeight : 1;
    c.width = Math.max(1, Math.round(height * ratio));
    c.height = Math.max(1, Math.round(height));
    if (img?.complete) g.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  if (o.logo === "dvd") {
    // Évocation du logo des lecteurs de DVD : sigle épais et penché, disque dessous.
    const top = height * 0.62;
    g.font = font(900, top, "italic");
    const wText = g.measureText("DVD").width;
    c.width = Math.ceil(wText * 1.08);
    c.height = Math.ceil(height);
    g.fillStyle = "#fff";
    g.font = font(900, top, "italic");
    g.textBaseline = "alphabetic";
    g.fillText("DVD", c.width * 0.04, top * 0.86);
    const cy = height * 0.8;
    const rx = c.width * 0.48;
    const ry = height * 0.16;
    g.beginPath();
    g.ellipse(c.width / 2, cy, rx, ry, 0, 0, Math.PI * 2);
    g.fill();
    g.globalCompositeOperation = "destination-out";
    g.font = font(800, ry * 1.15);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.letterSpacing = `${ry * 0.35}px`;
    g.fillText("VIDEO", c.width / 2, cy + ry * 0.06);
    return c;
  }
  const text = o.logo === "text" ? (o.text || "MonitorMG").slice(0, 40) : "MonitorMG";
  g.font = font(700, height * 0.7);
  c.width = Math.ceil(g.measureText(text).width + height * 0.2);
  c.height = Math.ceil(height);
  g.fillStyle = "#fff";
  g.font = font(700, height * 0.7);
  g.textBaseline = "middle";
  g.fillText(text, height * 0.1, height / 2);
  return c;
}

/** Logo blanc recoloré dans la teinte voulue ; une image garde ses couleurs, teinte tournée. */
function tinted(src, hue, image) {
  const c = document.createElement("canvas");
  c.width = src.width;
  c.height = src.height;
  const g = c.getContext("2d");
  if (image) {
    g.filter = `hue-rotate(${hue}deg)`;
    g.drawImage(src, 0, 0);
    return c;
  }
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = `hsl(${hue} 90% 60%)`;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

const SAVERS = [
  {
    id: "logo",
    name: "Logo rebondissant",
    credit: "D'après bouncingdvdlogo.com, de tbayri, et l'écran de veille des lecteurs de DVD",
    note: "DVD Video est une marque de DVD Format/Logo Licensing Corporation : le logo est redessiné ici, l'original n'est pas repris. Pour l'utiliser, choisissez Image.",
    options: [
      { key: "logo", type: "choice", label: "Logo", default: "dvd", values: [["dvd", "DVD"], ["monitormg", "MonitorMG"], ["text", "Texte"], ["image", "Image"]] },
      { key: "text", type: "text", label: "Texte", default: "MonitorMG", when: (o) => o.logo === "text" },
      { key: "image", type: "image", label: "Image", default: "", when: (o) => o.logo === "image" },
      { key: "size", type: "range", label: "Taille", default: 22, min: 8, max: 40, unit: "%" },
      { key: "speed", type: "range", label: "Vitesse", default: 4, min: 1, max: 10 },
      { key: "corners", type: "bool", label: "Compter les coins", hint: "Le logo touche-t-il un coin ? Le compteur le dit", default: false },
    ],
    start(ctx, o, w, h) {
      if (o.logo === "image" && o.image && !o._img) {
        o._img = new Image();
        o._img.src = o.image;
      }
      let base = null;
      let hue = nextHue();
      let art = null;
      const size = () => {
        base = logoCanvas(o, Math.max(16, (w * o.size) / 100 / 2.2));
        art = tinted(base, hue, o.logo === "image");
      };
      size();
      let x = rand(0, Math.max(1, w - base.width));
      let y = rand(0, Math.max(1, h - base.height));
      const v = h * (0.05 + o.speed * 0.025);
      let vx = (Math.random() < 0.5 ? -1 : 1) * v * Math.SQRT1_2;
      let vy = (Math.random() < 0.5 ? -1 : 1) * v * Math.SQRT1_2;
      let corners = 0;
      return (dt) => {
        // Image pas encore chargée au départ : dessinée dès qu'elle l'est.
        if (o._img && !o._ready && o._img.complete) {
          o._ready = true;
          size();
        }
        x += vx * dt;
        y += vy * dt;
        let hitX = false;
        let hitY = false;
        if (x <= 0 || x + base.width >= w) {
          vx = x <= 0 ? Math.abs(vx) : -Math.abs(vx);
          x = Math.min(Math.max(0, x), Math.max(0, w - base.width));
          hitX = true;
        }
        if (y <= 0 || y + base.height >= h) {
          vy = y <= 0 ? Math.abs(vy) : -Math.abs(vy);
          y = Math.min(Math.max(0, y), Math.max(0, h - base.height));
          hitY = true;
        }
        if (hitX || hitY) {
          hue = nextHue(hue);
          art = tinted(base, hue, o.logo === "image");
          if (hitX && hitY) corners++;
        }
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(art, Math.round(x), Math.round(y));
        if (o.corners) {
          ctx.font = `${Math.max(11, h * 0.018)}px "Segoe UI", sans-serif`;
          ctx.fillStyle = "rgb(255 255 255 / 0.35)";
          ctx.textAlign = "right";
          ctx.textBaseline = "bottom";
          ctx.fillText(t("Coins : {0}", corners), w - h * 0.02, h - h * 0.02);
        }
      };
    },
  },
  {
    id: "stars",
    name: "Champ d'étoiles",
    credit: "D'après « Starfield Simulation », Windows 3.1 (Microsoft, 1992)",
    options: [
      { key: "count", type: "range", label: "Étoiles", default: 500, min: 100, max: 2000, step: 50 },
      { key: "speed", type: "range", label: "Vitesse", default: 4, min: 1, max: 10 },
    ],
    start(ctx, o) {
      // Coordonnées dans [-1, 1], profondeur dans ]0, 1] : l'étoile approche quand z baisse.
      const star = (far) => ({ x: rand(-1, 1), y: rand(-1, 1), z: far ? 1 : rand(0.05, 1) });
      const stars = Array.from({ length: o.count }, () => star(false));
      return (dt, w, h) => {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, w, h);
        const f = Math.max(w, h) * 0.5;
        const step = dt * (0.04 + o.speed * 0.05);
        ctx.fillStyle = "#fff";
        for (let i = 0; i < stars.length; i++) {
          const s = stars[i];
          s.z -= step;
          const px = w / 2 + (s.x / s.z) * f;
          const py = h / 2 + (s.y / s.z) * f;
          if (s.z <= 0.01 || px < 0 || px > w || py < 0 || py > h) {
            stars[i] = star(true);
            continue;
          }
          const r = Math.max(0.6, (1 - s.z) * 3);
          ctx.globalAlpha = Math.min(1, (1 - s.z) * 1.6);
          ctx.fillRect(px - r / 2, py - r / 2, r, r);
        }
        ctx.globalAlpha = 1;
      };
    },
  },
  {
    id: "polygons",
    name: "Polygones",
    credit: "D'après « Mystify Your Mind », Windows 3.1 (Microsoft, 1992)",
    options: [
      { key: "shapes", type: "range", label: "Figures", default: 2, min: 1, max: 4 },
      { key: "corners", type: "range", label: "Sommets", default: 4, min: 3, max: 8 },
      { key: "trail", type: "range", label: "Traînée", default: 8, min: 1, max: 24 },
      { key: "speed", type: "range", label: "Vitesse", default: 5, min: 1, max: 10 },
    ],
    start(ctx, o, w, h) {
      const v = Math.min(w, h) * (0.06 + o.speed * 0.04);
      const shapes = Array.from({ length: o.shapes }, () => ({
        hue: rand(0, 360),
        pts: Array.from({ length: o.corners }, () => ({ x: rand(0, w), y: rand(0, h), vx: rand(-v, v), vy: rand(-v, v) })),
        past: [],
      }));
      let since = 0;
      return (dt, W, H) => {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, W, H);
        since += dt;
        for (const s of shapes) {
          for (const p of s.pts) {
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            if (p.x < 0 || p.x > W) p.vx = -p.vx;
            if (p.y < 0 || p.y > H) p.vy = -p.vy;
            p.x = Math.min(Math.max(0, p.x), W);
            p.y = Math.min(Math.max(0, p.y), H);
          }
          s.hue = (s.hue + dt * 20) % 360;
          // Un écho toutes les 40 ms : la traînée garde le même espacement quelle que soit la cadence.
          if (since >= 0.04) {
            s.past.unshift(s.pts.map((p) => [p.x, p.y]));
            s.past.length = Math.min(s.past.length, o.trail);
          }
          ctx.lineWidth = Math.max(1, Math.min(W, H) / 600);
          s.past.forEach((pts, i) => {
            ctx.strokeStyle = `hsl(${s.hue} 85% 60% / ${1 - i / (o.trail + 1)})`;
            ctx.beginPath();
            pts.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
            ctx.closePath();
            ctx.stroke();
          });
        }
        if (since >= 0.04) since = 0;
      };
    },
  },
  {
    id: "rain",
    name: "Pluie de caractères",
    credit: "D'après le générique de « Matrix » (1999), dessiné par Simon Whiteley",
    options: [
      { key: "color", type: "choice", label: "Couleur", default: "green", values: [["green", "Vert"], ["cyan", "Cyan"], ["amber", "Ambre"], ["white", "Blanc"]] },
      { key: "speed", type: "range", label: "Vitesse", default: 5, min: 1, max: 10 },
      { key: "density", type: "range", label: "Densité", default: 6, min: 1, max: 10 },
    ],
    start(ctx, o, w, h) {
      const hue = { green: 130, cyan: 185, amber: 38, white: 0 }[o.color] ?? 130;
      const sat = o.color === "white" ? 0 : 90;
      // Kana demi-chasse, chiffres et quelques lettres, en partie retournés comme à l'écran.
      const chars = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789Z:.=*+-<>";
      const fs = Math.max(12, Math.round(h / 42));
      const cols = Math.ceil(w / fs);
      const drops = Array.from({ length: cols }, () => ({ y: rand(-h, 0), v: rand(0.7, 1.3), on: Math.random() < o.density / 10 }));
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      let acc = 0;
      return (dt, W, H) => {
        acc += dt;
        const stepTime = 0.11 - o.speed * 0.009;
        if (acc < stepTime) return;
        acc = 0;
        // Voile noir léger : les caractères s'éteignent peu à peu.
        ctx.fillStyle = "rgb(0 0 0 / 0.09)";
        ctx.fillRect(0, 0, W, H);
        ctx.font = `${fs}px "MS Gothic", "Yu Gothic", monospace`;
        ctx.textBaseline = "top";
        drops.forEach((d, i) => {
          if (!d.on) {
            if (Math.random() < 0.002 * o.density) d.on = true;
            return;
          }
          const x = i * fs;
          const ch = pick(chars);
          ctx.fillStyle = `hsl(${hue} ${sat}% 88%)`;
          if (Math.random() < 0.5) {
            ctx.save();
            ctx.translate(x + fs, d.y);
            ctx.scale(-1, 1);
            ctx.fillText(ch, 0, 0);
            ctx.restore();
          } else ctx.fillText(ch, x, d.y);
          // Le caractère d'avant reprend la couleur de la pluie.
          ctx.fillStyle = `hsl(${hue} ${sat}% 45%)`;
          ctx.fillText(pick(chars), x, d.y - fs);
          d.y += fs * d.v;
          if (d.y > H + fs) Object.assign(d, { y: rand(-H / 3, 0), v: rand(0.7, 1.3), on: Math.random() < o.density / 10 });
        });
      };
    },
  },
  {
    id: "life",
    name: "Jeu de la vie",
    credit: "Règles de John Horton Conway (1970)",
    options: [
      { key: "cell", type: "range", label: "Taille des cellules", default: 10, min: 4, max: 24, unit: "px" },
      { key: "speed", type: "range", label: "Générations par seconde", default: 10, min: 2, max: 30 },
      { key: "color", type: "choice", label: "Couleur", default: "blue", values: [["blue", "Bleu"], ["green", "Vert"], ["amber", "Ambre"], ["white", "Blanc"]] },
    ],
    start(ctx, o, w, h) {
      const hue = { blue: 205, green: 130, amber: 38, white: 0 }[o.color] ?? 205;
      const sat = o.color === "white" ? 0 : 80;
      const cw = Math.ceil(w / o.cell);
      const ch = Math.ceil(h / o.cell);
      let cells = new Uint8Array(cw * ch);
      let seen = [];
      const seed = () => {
        for (let i = 0; i < cells.length; i++) cells[i] = Math.random() < 0.28 ? 1 : 0;
        seen = [];
      };
      seed();
      let acc = 0;
      let age = 0;
      const draw = () => {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = `hsl(${hue} ${sat}% 62%)`;
        const s = o.cell;
        for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (cells[y * cw + x]) ctx.fillRect(x * s + 1, y * s + 1, s - 2, s - 2);
      };
      draw();
      return (dt) => {
        acc += dt;
        if (acc < 1 / o.speed) return;
        acc = 0;
        const next = new Uint8Array(cells.length);
        let alive = 0;
        for (let y = 0; y < ch; y++) {
          for (let x = 0; x < cw; x++) {
            let n = 0;
            for (let dy = -1; dy <= 1; dy++)
              for (let dx = -1; dx <= 1; dx++) if (dx || dy) n += cells[((y + dy + ch) % ch) * cw + ((x + dx + cw) % cw)];
            const c = cells[y * cw + x];
            const v = n === 3 || (c && n === 2) ? 1 : 0;
            next[y * cw + x] = v;
            alive += v;
          }
        }
        cells = next;
        age++;
        // Monde figé ou en boucle courte (même population trois fois de suite), ou trop vieux : on resème.
        seen.push(alive);
        if (seen.length > 6) seen.shift();
        const stuck = seen.length === 6 && ((seen[5] === seen[3] && seen[3] === seen[1]) || (seen[5] === seen[4] && seen[4] === seen[3]));
        if (alive === 0 || stuck || age > o.speed * 180) {
          seed();
          age = 0;
        }
        draw();
      };
    },
  },
  {
    id: "clock",
    name: "Horloge",
    credit: "Création MonitorMG",
    options: [
      { key: "seconds", type: "bool", label: "Secondes", default: true },
      { key: "date", type: "bool", label: "Date", default: true },
    ],
    start(ctx, o, w, h) {
      // L'heure change de place chaque minute : rien ne reste figé au même endroit de l'écran.
      let spot = null;
      let minute = -1;
      const time = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit", second: o.seconds ? "2-digit" : undefined });
      const day = new Intl.DateTimeFormat(LOCALE, { weekday: "long", day: "numeric", month: "long" });
      return (dt, W, H) => {
        const now = new Date();
        const big = Math.round(H * 0.16);
        const small = Math.round(big * 0.22);
        ctx.font = `200 ${big}px "Segoe UI Variable Display", "Segoe UI", sans-serif`;
        const text = time.format(now);
        const tw = ctx.measureText(text).width;
        const block = big + (o.date ? small * 2 : 0);
        if (now.getMinutes() !== minute || !spot) {
          minute = now.getMinutes();
          spot = { x: rand(0, Math.max(0, W - tw)), y: rand(0, Math.max(0, H - block)) };
        }
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, W, H);
        ctx.textBaseline = "top";
        ctx.textAlign = "left";
        ctx.fillStyle = "rgb(235 235 235)";
        ctx.fillText(text, spot.x, spot.y);
        if (o.date) {
          ctx.font = `400 ${small}px "Segoe UI Variable Display", "Segoe UI", sans-serif`;
          ctx.fillStyle = "rgb(160 160 160)";
          const d = day.format(now);
          ctx.fillText(d.charAt(0).toUpperCase() + d.slice(1), spot.x + big * 0.06, spot.y + big * 1.08);
        }
      };
    },
  },
];

/** Réglages complétés par les valeurs par défaut, ramenés dans leurs bornes. */
function saverOptions(s, given = {}) {
  const o = {};
  for (const opt of s.options) {
    let v = given[opt.key] ?? opt.default;
    if (opt.type === "range") v = Math.min(opt.max, Math.max(opt.min, Number(v) || opt.default));
    if (opt.type === "bool") v = !!v;
    if (opt.type === "choice" && !opt.values.some(([x]) => x === v)) v = opt.default;
    if (opt.type === "text" || opt.type === "image") v = String(v ?? "");
    o[opt.key] = v;
  }
  return o;
}

/**
 * Anime un économiseur dans un canevas, à sa taille (redémarré s'il change de taille).
 * `still` : une seule image, pour qui préfère réduire les animations. Renvoie l'arrêt.
 */
function runSaver(canvas, id, given, { still = false } = {}) {
  const s = SAVERS.find((x) => x.id === id) ?? SAVERS[0];
  const o = saverOptions(s, given);
  const ctx = canvas.getContext("2d");
  let w = 0;
  let h = 0;
  let frame = null;
  let raf = 0;
  let last = 0;
  const tick = (now) => {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    frame(dt, w, h);
    raf = requestAnimationFrame(tick);
  };
  const fit = () => {
    cancelAnimationFrame(raf);
    const r = canvas.getBoundingClientRect();
    // Canevas caché (groupe replié) : plus rien ne tourne, sa taille retrouvée relance tout.
    if (!r.width || !r.height) return;
    const dpr = devicePixelRatio || 1;
    [w, h] = [r.width, r.height];
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    frame = s.start(ctx, o, w, h);
    // Image fixe : quelques secondes d'animation d'un coup, puis plus rien.
    if (still) for (let i = 0; i < 90; i++) frame(1 / 30, w, h);
    else {
      last = 0;
      raf = requestAnimationFrame(tick);
    }
  };
  const ro = new ResizeObserver(fit);
  ro.observe(canvas);
  fit();
  return () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
  };
}
