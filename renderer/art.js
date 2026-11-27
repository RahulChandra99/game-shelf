// Procedural poster art for games without a cover (and the demo's back-cover "screenshots").
// window.sceneArt(seedText, width, height) → an SVG string. The same text always draws the same
// scene, so a game keeps its look. Five motifs: synthwave sunset, ringed planet, night city,
// ocean waves and a misty forest, all tinted from a hue taken from the text.
(() => {
  let uid = 0;
  const hash = (s) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 2166136261);
  const rng = (seed) => { let x = seed || 1; return () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 4294967296; };
  const f = (n) => Math.round(n * 10) / 10;

  function sceneArt(text, w = 200, h = 300) {
    const seed = hash(text);
    const r = rng(seed);
    const H = seed % 360;
    const c = (dh, s, l, a = 1) => `hsla(${(H + dh + 360) % 360},${s}%,${l}%,${a})`;
    const id = `sa${uid++}`;
    const motif = seed % 5;
    const sky = (top, mid, bottom) => `<linearGradient id="${id}s" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${top}"/><stop offset=".6" stop-color="${mid}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`;
    const stars = (n, maxY) => Array.from({ length: n }, () =>
      `<circle cx="${f(r() * w)}" cy="${f(r() * maxY)}" r="${f(r() * 1.1 + 0.3)}" fill="#fff" opacity="${f(r() * 0.7 + 0.2)}"/>`).join('');
    const ridge = (baseY, amp, steps, fill) => {
      let d = `M0 ${h} L0 ${f(baseY)}`;
      for (let i = 1; i <= steps; i++) d += ` L${f((w / steps) * i)} ${f(baseY - r() * amp)}`;
      return `<path d="${d} L${w} ${h} Z" fill="${fill}"/>`;
    };
    let defs = '', body = '';
    const m = Math.min(w, h);

    if (motif === 0) { // synthwave sunset over mountains
      defs = sky(c(260, 60, 10), c(300, 70, 32), c(330, 85, 55));
      const cy = h * 0.52, rad = m * 0.26;
      body = `<rect width="${w}" height="${h}" fill="url(#${id}s)"/>${stars(30, h * 0.4)}
        <circle cx="${w / 2}" cy="${f(cy)}" r="${f(rad)}" fill="${c(40, 95, 62)}"/>
        ${[0, 1, 2, 3, 4].map((i) => `<rect x="0" y="${f(cy + rad * (0.15 + i * 0.18))}" width="${w}" height="${f(rad * 0.05 + i * 1.2)}" fill="${c(300, 70, 32)}"/>`).join('')}
        ${ridge(h * 0.66, h * 0.12, 7, c(270, 45, 16))}${ridge(h * 0.76, h * 0.08, 9, c(260, 40, 8))}`;
    } else if (motif === 1) { // ringed planet in deep space
      defs = `<radialGradient id="${id}p" cx=".35" cy=".35" r=".75"><stop offset="0" stop-color="${c(0, 70, 62)}"/><stop offset="1" stop-color="${c(30, 60, 18)}"/></radialGradient>`;
      const px = w * (0.35 + r() * 0.3), py = h * (0.35 + r() * 0.2), pr = m * 0.3;
      body = `<rect width="${w}" height="${h}" fill="${c(220, 40, 6)}"/>${stars(70, h)}
        <circle cx="${f(px)}" cy="${f(py)}" r="${f(pr)}" fill="url(#${id}p)"/>
        <ellipse cx="${f(px)}" cy="${f(py)}" rx="${f(pr * 1.7)}" ry="${f(pr * 0.38)}" fill="none" stroke="${c(40, 80, 72, 0.75)}" stroke-width="${f(m * 0.025)}" transform="rotate(-18 ${f(px)} ${f(py)})"/>
        <circle cx="${f(w * 0.82)}" cy="${f(h * 0.78)}" r="${f(m * 0.05)}" fill="${c(180, 30, 70)}"/>`;
    } else if (motif === 2) { // night city skyline
      defs = sky(c(230, 50, 8), c(250, 55, 20), c(280, 60, 34));
      let x = 0, b = '';
      while (x < w) {
        const bw = w * (0.08 + r() * 0.12), bh = h * (0.25 + r() * 0.4);
        b += `<rect x="${f(x)}" y="${f(h - bh)}" width="${f(bw)}" height="${f(bh)}" fill="${c(240, 35, 6 + r() * 6)}"/>`;
        for (let yy = h - bh + 6; yy < h - 6; yy += 9) for (let xx = x + 4; xx < x + bw - 4; xx += 7) {
          if (r() < 0.32) b += `<rect x="${f(xx)}" y="${f(yy)}" width="3" height="4" fill="${c(45, 95, 70, 0.85)}"/>`;
        }
        x += bw + 2;
      }
      body = `<rect width="${w}" height="${h}" fill="url(#${id}s)"/>${stars(25, h * 0.4)}
        <circle cx="${f(w * 0.72)}" cy="${f(h * 0.2)}" r="${f(m * 0.1)}" fill="${c(50, 40, 88)}"/>${b}`;
    } else if (motif === 3) { // ocean waves under a low sun
      defs = sky(c(190, 55, 22), c(20, 75, 55), c(35, 90, 70));
      const horizon = h * 0.5;
      let waves = '';
      for (let i = 0; i < 5; i++) {
        const y = horizon + i * (h * 0.11), a = h * 0.03 + i * 2, l = 30 - i * 4;
        waves += `<path d="M0 ${f(y)} Q ${f(w * 0.25)} ${f(y - a)} ${f(w * 0.5)} ${f(y)} T ${w} ${f(y)} L ${w} ${h} L 0 ${h} Z" fill="${c(190 + i * 5, 55, l)}"/>`;
      }
      body = `<rect width="${w}" height="${h}" fill="url(#${id}s)"/>
        <circle cx="${f(w * (0.3 + r() * 0.4))}" cy="${f(horizon - m * 0.02)}" r="${f(m * 0.2)}" fill="${c(40, 95, 75)}"/>${waves}`;
    } else { // misty forest
      defs = sky(c(120, 25, 30), c(140, 30, 50), c(160, 30, 70));
      let trees = '';
      for (let layer = 0; layer < 3; layer++) {
        const baseY = h * (0.62 + layer * 0.13), l = 32 - layer * 11;
        for (let x = -10; x < w + 10; x += w * (0.07 + r() * 0.05)) {
          const th = h * (0.2 + r() * 0.15), tw = th * 0.38;
          trees += `<path d="M${f(x)} ${f(baseY - th)} L${f(x + tw / 2)} ${f(baseY)} L${f(x - tw / 2)} ${f(baseY)} Z" fill="${c(130, 30, l)}"/>`;
        }
        trees += `<rect x="0" y="${f(baseY)}" width="${w}" height="${h}" fill="${c(130, 30, l)}"/>`;
      }
      body = `<rect width="${w}" height="${h}" fill="url(#${id}s)"/>
        <circle cx="${f(w * 0.68)}" cy="${f(h * 0.22)}" r="${f(m * 0.12)}" fill="${c(60, 40, 92, 0.9)}"/>${trees}`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs>${defs}</defs>${body}</svg>`;
  }

  window.sceneArt = sceneArt;
})();
