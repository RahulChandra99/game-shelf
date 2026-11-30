(() => {
  const ACCENT = {
    'Favourites': '#ff5d8f',
    'Recently Played': '#f5c542',
    'Most Played': '#f5c542',
    'Not Played Yet': '#9a8f86',
    'Steam': '#5aa9e6',
    'Epic Games': '#d8d8d8',
    'Ubisoft Connect': '#4c84ff',
    'Xbox': '#45c445',
    'PC': '#ff8a3d',
    'Emulated': '#e2507f',
    'Results': '#ffc480',
  };
  const RECENT_KEY = 'gameShelf.recent';
  const PREVIEW = !window.shelfAPI;
  function applyTheme(t) {
    const theme = ['store', 'walnut', 'oak', 'midnight', 'neon', 'glass', 'arcade', 'gameboy', 'vhs'].includes(t) ? t : 'store';
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('gameShelf.theme', theme); } catch { /* ignore */ }
  }
  try { applyTheme(localStorage.getItem('gameShelf.theme')); } catch { applyTheme('store'); }
  try { document.documentElement.dataset.cases = localStorage.getItem('gameShelf.cases') || 'covers'; } catch { document.documentElement.dataset.cases = 'covers'; }
  // The shop sign's name (90s Game Store theme). Remembered locally so the start-up sign shows it at once.
  const DEFAULT_SHOP = 'PRESS START';
  function applyShopName(n) {
    const name = (n || '').trim() || DEFAULT_SHOP;
    for (const e of document.querySelectorAll('.shop-name')) e.textContent = name.toUpperCase();
    try { localStorage.setItem('gameShelf.shopName', n || ''); } catch { /* ignore */ }
  }
  try { applyShopName(localStorage.getItem('gameShelf.shopName')); } catch { applyShopName(''); }

  // In the app, preload.js exposes window.shelfAPI. Opened as a plain web page it shows an empty shelf.
  const api = window.shelfAPI || {
    getLibrary: async () => ({ games: [], shelfOrder: [] }),
    getInfo: async () => ({ demo: false }),
    launch: async (g) => toast(`Open this in the app to start ${g.name}`),
    coverUrl: (file) => file,
    assetUrl: (rel) => rel,
    getDetails: async () => null,
    onLibraryChanged: () => {},
    onPlay: () => {},
    onLaunchStatus: () => {},
    gameMenu: null,
    shelfMenu: null,
    hideShelf: null,
    toggleFavourite: null,
    arrangeMenu: null,
    themeMenu: null,
    hoverMenu: null,
    onHoverSound: () => {},
  };

  const noop = () => {};
  const sfx = window.sfx || { welcome: noop, shelfIn: noop, hover: noop, pick: noop, flip: noop, play: noop, land: noop, enabled: false };

  const $ = (s) => document.querySelector(s);
  const shelvesEl = $('#shelves');
  const searchEl = $('#search');
  const chipsEl = $('#chips');
  let lib = { games: [], shelfOrder: [] };
  let filter = 'All';
  let launching = false;
  let firstRender = true;

  // ---------- helpers ----------
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } },
    set(v) { try { localStorage.setItem(RECENT_KEY, JSON.stringify(v)); } catch { /* ignore */ } },
  };
  const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const accentOf = (n) => ACCENT[n] || `hsl(${hue(n)}, 70%, 62%)`;
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2600);
  }

  function artNode(g) {
    if (g.cover) {
      const img = new Image(); img.src = api.coverUrl(g.cover, g.coverV); img.alt = ''; img.draggable = false; img.decoding = 'async';
      return img;
    }
    // No cover art: draw a poster scene for it (renderer/art.js) with the title over it.
    const scene = window.sceneArt ? window.sceneArt(g.name) : '';
    const gen = el('div', 'gen', `${scene}<div class="t">${esc(g.name)}</div><div class="p">${esc(g.platform)}</div>`);
    gen.style.setProperty('--hue', hue(g.name));
    return gen;
  }

  // 16:9 generated scenes standing in for screenshots (demo games).
  function sceneShot(text) {
    const d = el('div', 'shot', window.sceneArt ? window.sceneArt(text, 320, 180) : '');
    return d;
  }

  function measure() {
    // --stride: how far apart cases sit (the display stand overlaps them in two staggered rows)
    const probe = el('div'); probe.style.cssText = 'position:absolute;visibility:hidden;width:var(--stride, var(--w));height:var(--gap)';
    const probe2 = el('div'); probe2.style.cssText = 'position:absolute;visibility:hidden;width:calc(var(--w) - var(--stride, var(--w)))';
    document.body.appendChild(probe2);
    const overhang = probe2.getBoundingClientRect().width;
    probe2.remove();
    document.body.appendChild(probe);
    const r = probe.getBoundingClientRect();
    probe.remove();
    const width = shelvesEl.clientWidth - parseFloat(getComputedStyle(shelvesEl).paddingLeft) * 2 - 36;
    // Narrow styles (spines) give each section a minimum width so its brass label fits.
    const rootCss = getComputedStyle(document.documentElement);
    const segMin = parseFloat(rootCss.getPropertyValue('--seg-min')) || 0;
    const tagChar = parseFloat(rootCss.getPropertyValue('--tag-char')) || 7.5; // label width per letter
    return { caseW: r.width, gap: r.height, width: width - overhang, segMin, overhang, tagChar };
  }

  // Pack platform groups onto shared shelves, separated by bookends.
  // A small group is moved to the next shelf rather than split.
  function pack(gs, { caseW, gap, width, segMin = 0, overhang = 0, tagChar = 7.5 }) {
    // the brass label is ~7.5px per uppercase letter plus its dot, count and padding
    const labelW = (name) => (segMin ? Math.max(segMin, name.length * tagChar + 60) : 0);
    let minW = 0;
    const segW = (n) => Math.max(n * caseW + (n - 1) * gap, minW);
    const perRow = Math.max(1, Math.floor((width + gap) / (caseW + gap)));
    const divW = 10 + gap + overhang;
    const rows = [];
    let cur = { segs: [], used: 0 };
    const flush = () => { if (cur.segs.length) rows.push(cur); cur = { segs: [], used: 0 }; };
    let prevTop = false;
    for (const grp of gs) {
      if (prevTop && !grp.top) flush(); // Favourites and Recently Played have a shelf of their own
      prevTop = !!grp.top;
      const games = [...grp.games];
      minW = labelW(grp.name);
      let first = true;
      while (games.length) {
        const lead = cur.segs.length ? divW + gap : 0;
        let fit = Math.floor((width - cur.used - lead + gap) / (caseW + gap));
        if (fit >= 1 && cur.used + lead + segW(Math.min(fit, games.length)) > width) fit = 0;
        const wouldSplit = fit < games.length;
        if (cur.segs.length && (fit < 1 || (wouldSplit && (games.length <= perRow || fit < 3)))) { flush(); continue; }
        const take = Math.max(1, Math.min(fit, games.length));
        cur.segs.push({ name: grp.name, total: grp.games.length, cont: !first, minW, games: games.splice(0, take) });
        cur.used += lead + segW(take);
        first = false;
        if (games.length) flush();
      }
    }
    flush();
    return rows;
  }

  // ---------- rendering ----------
  function groups() {
    const q = searchEl.value.trim().toLowerCase();
    if (q) {
      const hits = lib.games.filter((g) => g.name.toLowerCase().includes(q) || g.platform.toLowerCase().includes(q));
      return [{ name: 'Results', games: hits }];
    }
    const out = [];
    const mode = lib.arrange || 'platform';
    const pool = filter === 'All' ? lib.games : lib.games.filter((g) => g.shelf === filter);
    const byName = (a, b) => a.name.localeCompare(b.name);
    const favs = (lib.favourites || []).map((k) => pool.find((g) => g.key === k)).filter(Boolean);
    if (favs.length) out.push({ name: 'Favourites', games: favs, top: true });
    const recent = store.get().map((k) => pool.find((g) => g.key === k)).filter(Boolean);
    if (filter === 'All' && recent.length && mode !== 'played') out.push({ name: 'Recently Played', games: recent, top: true });

    if (mode === 'genre') {
      const by = new Map();
      for (const g of pool) {
        const n = (lib.genreOverride || {})[g.key] || genreOf.get(g.key) || 'Other';
        if (!by.has(n)) by.set(n, []);
        by.get(n).push(g);
      }
      [...by.entries()].sort((a, b) => (a[0] === 'Other') - (b[0] === 'Other') || b[1].length - a[1].length || a[0].localeCompare(b[0]))
        .forEach(([name, games]) => out.push({ name, games: games.sort(byName) }));
    } else if (mode === 'az') {
      const by = new Map();
      for (const g of [...pool].sort(byName)) {
        const c = g.name.charAt(0).toUpperCase();
        const n = /[A-Z]/.test(c) ? c : '#';
        if (!by.has(n)) by.set(n, []);
        by.get(n).push(g);
      }
      for (const [name, games] of by) out.push({ name, games });
    } else if (mode === 'played') {
      const plays = lib.plays || {};
      const played = pool.filter((g) => plays[g.key] > 0).sort((a, b) => plays[b.key] - plays[a.key] || byName(a, b));
      if (played.length) out.push({ name: 'Most Played', games: played });
      out.push({ name: 'Not Played Yet', games: pool.filter((g) => !(plays[g.key] > 0)).sort(byName) });
    } else {
      const names = [...new Set([...(lib.shelfOrder || []), ...pool.map((g) => g.shelf)])];
      for (const n of names) {
        const games = pool.filter((g) => g.shelf === n);
        if (games.length) out.push({ name: n, games });
      }
    }
    return out;
  }

  // ---------- genres (from each game's back-cover details) ----------
  // Store and Wikipedia genres are long lists ("Action", "Adventure", "Action role-playing game");
  // each game goes on the shelf of its most specific one.
  const GENRES = [
    ['Racing', /racing|driving/i], ['Sports', /sport|football|soccer|skateboard|basketball/i], ['Fighting', /fighting|beat .?em/i],
    ['Strategy', /strateg|tactic|4x|tower defen/i], ['Simulation', /simulat|management|city.?build/i],
    ['Horror', /horror/i], ['RPG', /role.?playing|\brpg\b/i], ['Shooter', /shoot|fps/i], ['Platformer', /platform/i],
    ['Puzzle', /puzzle/i], ['Survival', /survival/i],
    ['Action-Adventure', /action.?adventure|\baction\b[\s\S]*\badventure\b|\badventure\b[\s\S]*\baction\b/i],
    ['Adventure', /adventure/i], ['Action', /action/i],
    ['Casual', /casual|party|family/i], ['Indie', /indie/i],
  ];
  const genreOf = new Map();
  function primaryGenre(list) {
    const all = (list || []).join(' | ');
    for (const [name, re] of GENRES) if (re.test(all)) return name;
    return list && list[0] ? list[0] : null;
  }
  let genresLoading = null;
  function loadGenres() {
    if (genresLoading) return genresLoading;
    const todo = lib.games.filter((g) => !genreOf.has(g.key));
    if (!todo.length) return Promise.resolve();
    genresLoading = (async () => {
      const queue = [...todo];
      const worker = async () => {
        for (let g; (g = queue.shift());) {
          try { const d = await api.getDetails(g.key); genreOf.set(g.key, (d && d.genre) || primaryGenre(d && d.genres) || 'Other'); } catch { genreOf.set(g.key, 'Other'); }
        }
      };
      await Promise.all([worker(), worker(), worker()]);
    })().finally(() => { genresLoading = null; });
    return genresLoading;
  }

  function renderChips() {
    chipsEl.innerHTML = '';
    const names = ['All', ...new Set(lib.games.map((g) => g.shelf))];
    const order = lib.shelfOrder || [];
    names.sort((a, b) => (a === 'All' ? -1 : b === 'All' ? 1 : (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99)));
    for (const n of names) {
      const c = el('button', 'chip', esc(n));
      if (n === 'All') c.dataset.all = '';
      c.style.setProperty('--accent', ACCENT[n] || '#ffc480');
      c.setAttribute('aria-pressed', String(n === filter));
      c.onclick = () => { filter = n; searchEl.value = ''; renderChips(); render(); };
      chipsEl.appendChild(c);
    }
  }

  // Shrink the covers step by step until every shelf fits on one screen (no scrolling).
  let fit = 1;
  function render() {
    const root = document.documentElement;
    const intro = firstRender;
    for (;;) {
      root.style.setProperty('--fit', fit);
      build();
      if (innerWidth <= 760 || fit <= 0.6 || root.scrollHeight <= innerHeight + 1) break;
      fit = Math.round((fit - 0.05) * 100) / 100;
    }
    firstRender = false;
    if (intro) {
      // One landing sound per case, timed to its drop-in (CSS: --s * 110ms + --i * 45ms delay,
      // touching the board ~0.3 s into the spring) and placed in stereo where it sits.
      const drops = [...shelvesEl.querySelectorAll('.case')].map((c) => {
        const r = c.getBoundingClientRect();
        const s = parseFloat(c.style.getPropertyValue('--s')) || 0;
        const i = parseFloat(c.style.getPropertyValue('--i')) || 0;
        return { delay: s * 0.11 + i * 0.045 + 0.3, pan: ((r.left + r.width / 2) / innerWidth) * 2 - 1 };
      });
      if (!reduceMotion()) sfx.shelfIn(drops);
    }
  }

  function build() {
    shelvesEl.classList.toggle('no-intro', !firstRender);
    shelvesEl.innerHTML = '';
    const gs = groups().filter((g) => g.games.length);
    if (!gs.length) {
      shelvesEl.appendChild(el('div', 'empty', searchEl.value
        ? 'No games match that search.'
        : '<b>No games found yet.</b><br>Game Shelf looks for game shortcuts on your desktop and for games installed through Steam, Epic, Ubisoft Connect and Xbox.<br>Right-click here → <b>Open settings file</b> to add a folder of shortcuts.'));
      return;
    }
    pack(gs, measure()).forEach((row, s) => {
      const shelf = el('section', 'shelf');
      const games = el('div', 'games');
      let i = 0;
      row.segs.forEach((seg, k) => {
        if (k) games.appendChild(el('div', 'divider'));
        const box = el('div', 'seg');
        box.style.setProperty('--accent', accentOf(seg.name));
        if (seg.minW) box.style.minWidth = `${seg.minW}px`;
        seg.games.forEach((g, j) => {
          const c = caseNode(g, i++, s);
          if (j % 2) c.classList.add('back'); // display stand: every other case on the raised back step
          box.appendChild(c);
        });
        box.append(el('div', 'riser'), el('div', 'glow'),
          el('div', 'tag', `${esc(seg.name)}${seg.cont ? '' : ` <small>${seg.total}</small>`}`));
        games.appendChild(box);
      });
      shelf.append(games, el('div', 'board', '<div class="top"></div><div class="front"></div>'));
      shelvesEl.appendChild(shelf);
    });
  }

  function caseNode(g, i, s) {
    const c = el('button', 'case');
    c.type = 'button';
    c.dataset.key = g.key;
    c.setAttribute('aria-label', `Play ${g.name}`);
    c.style.setProperty('--i', i); c.style.setProperty('--s', s);
    const tilt = el('div', 'tilt');
    const art = el('div', 'art'); art.appendChild(artNode(g));
    // Spine view: title down a slim spine over a blurred copy of the cover. Cartridge view: grip ridges.
    const sf = el('div', 'sf');
    const sfBg = el('div', 'sf-bg');
    if (g.cover) sfBg.style.backgroundImage = `url("${api.coverUrl(g.cover, g.coverV)}")`;
    else sfBg.style.setProperty('--hue', hue(g.name));
    const sfTitle = el('div', 'sf-title'); sfTitle.textContent = g.name;
    const sfMark = el('div', 'sf-mark'); sfMark.textContent = (g.platform || '?').charAt(0);
    sf.append(sfBg, el('div', 'sf-band'), sfTitle, sfMark);
    tilt.append(art, el('div', 'spine'), sf, el('div', 'cart-grip'), el('div', 'shine'));
    c.dataset.platform = g.platform || '';
    {
      const h = hue(g.name);
      tilt.dataset.price = `£${[9, 12, 14, 17, 19, 24, 29, 34, 39, 44][h % 10]}.99`;
      tilt.style.setProperty('--sticker', ['#ff9a1f', '#ff4f7b', '#3fd0ff', '#b8f23a', '#ffd51e'][(h >> 2) % 5]);
    }
    if ((lib.favourites || []).includes(g.key)) tilt.appendChild(el('div', 'fav-badge', '♥'));
    c.append(el('div', 'shadow'), tilt, el('div', 'label', `${esc(g.name)}<small>${esc(g.platform)}</small>`));
    c.addEventListener('pointermove', (e) => {
      const r = c.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      c.style.setProperty('--ry', `${(x - .5) * 22}deg`);
      c.style.setProperty('--rx', `${(.5 - y) * 16 - 4}deg`);
      c.style.setProperty('--mx', `${x * 100}%`);
      c.style.setProperty('--my', `${y * 100}%`);
    });
    c.addEventListener('pointerenter', () => {
      if (viewer || launching) return;
      const r = c.getBoundingClientRect();
      sfx.hover(((r.left + r.width / 2) / innerWidth) * 2 - 1); // stereo: left games sound left
    });
    c.addEventListener('pointerleave', () => { ['--rx', '--ry'].forEach((p) => c.style.removeProperty(p)); });
    c.addEventListener('click', () => openCase(g, c));
    if (api.gameMenu) c.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); api.gameMenu(g.key); });
    return c;
  }

  // ---------- case viewer: pull the case off the shelf and turn it over ----------
  let viewer = null;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const txt = (tag, cls, text) => { const e = el(tag, cls); e.textContent = text; return e; };

  function barcode(seed) {
    let x = (seed >>> 0) || 7;
    const rnd = () => (x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 4294967296;
    const box = el('div', 'b-barcode');
    const bars = el('div', 'bars');
    for (let i = 0; i < 44; i++) {
      const b = el('i');
      b.style.width = `${1 + Math.floor(rnd() * 3)}px`;
      b.style.marginRight = `${1 + Math.floor(rnd() * 2)}px`;
      bars.appendChild(b);
    }
    const digits = String(seed).padStart(12, '5').slice(-12);
    box.append(bars, txt('div', 'digits', `${digits[0]} ${digits.slice(1, 7)} ${digits.slice(7)}`));
    return box;
  }

  function backNode(g) {
    const back = el('div', 'face back loading');
    const art = el('div', 'b-art');
    if (g.cover) art.style.backgroundImage = `url("${api.coverUrl(g.cover, g.coverV)}")`;
    else {
      art.style.setProperty('--hue', hue(g.name));
      if (window.sceneArt) art.innerHTML = window.sceneArt(g.name);
    }
    const inner = el('div', 'b-inner');
    for (let i = 0; i < 7; i++) inner.appendChild(el('div', 'b-skel'));
    back.append(art, inner, el('div', 'b-spine'));
    return back;
  }

  function fillBack(back, g, d) {
    back.classList.remove('loading');
    back.classList.toggle('sparse', !d);
    const inner = back.querySelector('.b-inner');
    inner.innerHTML = '';

    const head = el('div', 'b-head');
    head.append(txt('h2', '', g.name), txt('div', 'b-genres', d?.genres?.length ? d.genres.join(' · ') : g.platform));
    inner.append(head, txt('p', 'b-blurb', d?.blurb || `Ready to play from your ${g.platform} library.`));

    const shots = el('div', d?.shots?.length || d?.genShots ? 'b-shots' : 'b-shots none');
    if (d?.shots?.length) {
      for (const p of d.shots) { const i = new Image(); i.src = api.assetUrl(p); i.alt = ''; i.draggable = false; shots.appendChild(i); }
    } else if (d?.genShots) {
      for (let i = 1; i <= 4; i++) shots.appendChild(sceneShot(`${g.name} · scene ${i}`));
    } else {
      shots.appendChild(artNode(g));
    }
    inner.appendChild(shots);

    if (d?.features?.length) {
      const ul = el('ul', 'b-feat');
      d.features.forEach((f) => ul.appendChild(txt('li', '', f)));
      inner.appendChild(ul);
    }

    if (d?.specs) {
      const specs = el('div', 'b-specs');
      specs.appendChild(txt('b', '', 'Minimum system requirements'));
      const dl = el('dl');
      for (const [k, label] of [['os', 'OS'], ['cpu', 'Processor'], ['ram', 'Memory'], ['gpu', 'Graphics'], ['storage', 'Storage']]) {
        if (d.specs[k]) dl.append(txt('dt', '', label), txt('dd', '', d.specs[k]));
      }
      specs.appendChild(dl);
      inner.appendChild(specs);
    }

    const foot = el('div', 'b-foot');
    if (d?.rating) {
      const r = el('div', 'b-rating');
      r.append(txt('span', '', d.rating.value), txt('small', '', d.rating.board));
      foot.appendChild(r);
    }
    const credits = d
      ? `${d.year ? `© ${d.year} ` : ''}${d.publisher || ''}.${d.developer ? ` Developed by ${d.developer}.` : ''} Plays via ${g.platform}.`
      : `Plays via ${g.platform}. No store details are available for this game.`;
    foot.append(txt('div', 'b-credits', credits), barcode(d?.appid || hue(g.name) * 104729));
    inner.appendChild(foot);
  }

  function flyTransform(from, to, w) {
    return `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / w})`;
  }

  async function openCase(g, caseEl) {
    if (launching || viewer) return;
    launching = true;
    const accent = getComputedStyle(caseEl).getPropertyValue('--accent');
    const from = caseEl.querySelector('.tilt').getBoundingClientRect();
    const h = Math.min(innerHeight * 0.74, 900), w = h / 1.5;
    const to = { left: (innerWidth - w) / 2, top: Math.max(16, (innerHeight - h - 96) / 2) };

    const v = el('div', 'viewer');
    v.style.setProperty('--accent', accent);
    const bg = el('div', 'v-bg');
    if (g.cover) bg.style.backgroundImage = `url("${api.coverUrl(g.cover, g.coverV)}")`;
    else if (window.sceneArt) bg.innerHTML = window.sceneArt(g.name, 160, 90);
    else bg.style.backgroundImage = `linear-gradient(160deg, hsl(${hue(g.name)}, 50%, 35%), #000)`;

    const box = el('div', 'v-case');
    Object.assign(box.style, { left: `${to.left}px`, top: `${to.top}px`, width: `${w}px`, height: `${h}px` });
    box.style.setProperty('--cw', `${w}px`);
    const tilt = el('div', 'v-tilt');
    const card = el('div', 'v-card');
    const front = el('div', 'face front');
    const art = el('div', 'art'); art.appendChild(artNode(g));
    front.append(art, el('div', 'spine'), el('div', 'shine'));
    const back = backNode(g);
    card.append(front, back);
    tilt.appendChild(card);
    box.appendChild(tilt);

    const controls = el('div', 'v-controls');
    controls.style.top = `${to.top + h + 28}px`;
    const playBtn = txt('button', 'v-btn primary', '▶  Play');
    const flipBtn = txt('button', 'v-btn', '⟲  Flip');
    const closeBtn = txt('button', 'v-btn', 'Close');
    const isFav = () => (lib.favourites || []).includes(g.key);
    const favBtn = txt('button', 'v-btn fav', '');
    const syncFav = () => { favBtn.textContent = isFav() ? '♥  Favourite' : '♡  Favourite'; favBtn.setAttribute('aria-pressed', String(isFav())); };
    syncFav();
    favBtn.onclick = () => {
      if (!api.toggleFavourite) return;
      const f = new Set(lib.favourites || []);
      if (f.has(g.key)) f.delete(g.key); else f.add(g.key);
      lib.favourites = [...f]; syncFav(); sfx.flip();
      api.toggleFavourite(g.key);
    };
    controls.append(playBtn, flipBtn, favBtn, closeBtn, txt('div', 'v-hint', 'Click the case to flip · Enter to play · Esc to close'));
    const status = el('div', 'v-status');
    status.append(txt('div', 'launch-kicker', 'Launching'), txt('div', 'launch-title', g.name), el('div', 'launch-bar'), txt('div', 'launch-step', ''));
    status.querySelector('.launch-bar').appendChild(el('span'));
    status.style.top = `${to.top + h + 20}px`;

    v.append(bg, box, controls, status);
    document.body.appendChild(v);
    caseEl.style.visibility = 'hidden';
    viewer = { g, caseEl, v, box, card, from, to, w, controls, status };

    const flip = () => { card.classList.toggle('flipped'); sfx.flip(); };
    viewer.flip = flip;
    card.addEventListener('click', flip);
    flipBtn.onclick = flip;
    closeBtn.onclick = closeCase;
    playBtn.onclick = playFromViewer;
    bg.addEventListener('click', closeCase);
    v.addEventListener('pointermove', (e) => {
      const r = box.getBoundingClientRect();
      tilt.style.setProperty('--ty', `${((e.clientX - (r.left + r.width / 2)) / innerWidth) * 26}deg`);
      tilt.style.setProperty('--tx', `${(-(e.clientY - (r.top + r.height / 2)) / innerHeight) * 18}deg`);
    });

    requestAnimationFrame(() => v.classList.add('on'));
    sfx.pick();
    const start = flyTransform(from, to, w);
    await box.animate([
      { transform: start },
      { transform: `translate(${(from.left - to.left) * 0.5}px, ${(from.top - to.top) * 0.5 - 90}px) scale(${(from.width / w + 1) / 2 * 1.06}) rotateZ(-3deg)`, offset: 0.5 },
      { transform: 'none' },
    ], { duration: reduceMotion() ? 1 : 700, easing: 'cubic-bezier(.2,.8,.2,1)' }).finished;
    launching = false;
    v.classList.add('ready');
    playBtn.focus({ preventScroll: true });

    api.getDetails(g.key).then((d) => fillBack(back, g, d)).catch(() => fillBack(back, g, null));
    await wait(220);
    if (viewer && viewer.card === card && !viewer.closing && !viewer.playing) { card.classList.add('flipped'); sfx.flip(); }
  }

  async function closeCase() {
    if (!viewer || viewer.closing) return;
    const vw = viewer;
    vw.closing = true;
    vw.v.classList.remove('ready');
    if (vw.card.classList.contains('flipped')) { vw.card.classList.remove('flipped'); sfx.flip(); await wait(reduceMotion() ? 0 : 520); }
    vw.v.classList.remove('on');
    await vw.box.animate([{ transform: 'none' }, { transform: flyTransform(vw.from, vw.to, vw.w) }],
      { duration: reduceMotion() ? 1 : 480, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' }).finished;
    sfx.land();
    vw.v.remove();
    vw.caseEl.style.visibility = '';
    viewer = null;
    if (pendingRender) { pendingRender = false; renderChips(); render(); }
  }

  // The open case: the inside tray with the game's disc, and the front cover as a lid on a hinge.
  function discStage(g) {
    const st = el('div', 'open-case');
    const tray = el('div', 'oc-tray');
    tray.append(el('div', 'oc-clips'), el('div', 'oc-hub'));
    const disc = el('div', 'oc-disc');
    const label = el('div', 'oc-label');
    if (g.cover) label.style.backgroundImage = `url("${api.coverUrl(g.cover, g.coverV)}")`;
    else if (window.sceneArt) label.innerHTML = window.sceneArt(g.name, 300, 300);
    else label.style.background = `hsl(${hue(g.name)}, 50%, 35%)`;
    disc.append(label, el('div', 'oc-sheen'), el('div', 'oc-ring'));
    tray.appendChild(disc);
    const lid = el('div', 'oc-lid');
    const front = el('div', 'oc-lid-front');
    const art = el('div', 'art'); art.appendChild(artNode(g));
    front.append(art, el('div', 'spine'), el('div', 'shine'));
    const inside = el('div', 'oc-lid-inside');
    if (g.cover) inside.style.backgroundImage = `linear-gradient(rgba(8,8,10,.62), rgba(8,8,10,.8)), url("${api.coverUrl(g.cover, g.coverV)}")`;
    lid.append(front, inside);
    st.append(tray, lid);
    return st;
  }

  // Play: the case turns to its front, the lid swings open, the disc lifts and spins while the
  // game starts, then everything closes up and goes back on the shelf.
  async function playFromViewer() {
    if (!viewer || viewer.closing || viewer.playing) return;
    const vw = viewer;
    const quick = reduceMotion();
    vw.playing = true;
    vw.v.classList.remove('ready');
    if (vw.card.classList.contains('flipped')) {
      vw.card.classList.remove('flipped'); sfx.flip();
      await wait(quick ? 0 : 750);
    }
    const stage = discStage(vw.g);
    vw.card.parentNode.appendChild(stage);
    vw.card.style.visibility = 'hidden';
    const step = vw.status.querySelector('.launch-step');
    const say = (text) => { step.textContent = text; step.classList.remove('in'); void step.offsetWidth; step.classList.add('in'); };
    let outcome = null;
    let resolveOutcome;
    const settled = new Promise((r) => { resolveOutcome = r; });
    vw.onStatus = (s) => {
      if (s.key !== vw.g.key) return;
      say(s.text);
      if (s.stage === 'running' || s.stage === 'timeout') { outcome = s.stage; resolveOutcome(); }
    };
    say('Opening the case…');
    vw.v.classList.add('playing');
    store.set([vw.g.key, ...store.get().filter((k) => k !== vw.g.key)].slice(0, 8));

    await wait(40);
    stage.classList.add('open');
    sfx.play();                                    // case snaps open, disc pops off the hub
    await wait(quick ? 0 : 620);
    stage.classList.add('spin');
    if (sfx.spin) sfx.spin();                      // disc spinning up
    const started = performance.now();
    let failed = false;
    try { await api.launch(vw.g); } catch (e) { failed = true; say(`Couldn't start ${vw.g.name}: ${e.message || e}`); vw.status.classList.add('failed'); }
    if (!failed) {
      // Keep the disc spinning until the game's window shows up (or 14 s), so the status means something.
      await Promise.race([settled, wait(14000)]);
      if (!outcome) say(`Still loading ${vw.g.name}. It will open when it's ready.`);
    }
    await wait(Math.max(failed ? 2600 : 1400, 2600 - (performance.now() - started)));
    vw.onStatus = null;

    vw.v.classList.remove('playing');
    stage.classList.remove('spin');
    await wait(quick ? 0 : 420);
    stage.classList.remove('open');
    await wait(quick ? 0 : 640);
    sfx.land();
    vw.card.style.visibility = '';
    stage.remove();
    await closeCase();
    if (filter === 'All' && !searchEl.value) render();
  }

  // ---------- ambience ----------
  function clock() {
    const d = new Date();
    $('#time').textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('#date').textContent = d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  }
  function dust() {
    const box = $('#dust');
    for (let i = 0; i < 34; i++) {
      const m = el('i');
      m.style.left = `${20 + Math.random() * 60}%`;
      m.style.top = `${30 + Math.random() * 70}%`;
      m.style.setProperty('--dx', `${(Math.random() - .5) * 120}px`);
      m.style.setProperty('--o', (.2 + Math.random() * .5).toFixed(2));
      m.style.animationDuration = `${14 + Math.random() * 18}s`;
      m.style.animationDelay = `${-Math.random() * 30}s`;
      const sz = 1.5 + Math.random() * 2.5; m.style.width = m.style.height = `${sz}px`;
      box.appendChild(m);
    }
  }

  // ---------- events ----------
  searchEl.addEventListener('input', () => { filter = 'All'; renderChips(); render(); });
  document.addEventListener('keydown', (e) => {
    if (viewer) {
      if (e.key === 'Escape') closeCase();
      else if (e.key === 'Enter') { e.preventDefault(); playFromViewer(); }
      else if (e.key === ' ' || e.key.toLowerCase() === 'f') { e.preventDefault(); viewer.flip(); }
      return;
    }
    if (e.key === 'Escape') { searchEl.value = ''; filter = 'All'; searchEl.blur(); renderChips(); render(); return; }
    if (document.activeElement !== searchEl && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') searchEl.focus();
  });
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { fit = 1; render(); }, 120); });

  // desktop-app extras
  if (api.shelfMenu) {
    document.addEventListener('contextmenu', (e) => {
      if (e.target.closest('input')) return;
      e.preventDefault(); api.shelfMenu();
    });
  }
  {
    const h = $('#helpBtn');
    if (api.setup) { h.hidden = false; h.onclick = () => window.gameShelfGuide && window.gameShelfGuide.start(); }
  }
  {
    const t = $('#themeBtn');
    if (api.themeMenu) t.onclick = () => api.themeMenu(); else t.hidden = true;
  }
  {
    const b = $('#arrangeBtn');
    if (api.arrangeMenu) b.onclick = () => api.arrangeMenu(); else b.hidden = true;
  }
  if (api.hideShelf) {
    const b = $('#deskBtn'); b.hidden = false; b.onclick = () => api.hideShelf();
  }
  {
    const b = $('#soundBtn');
    const sync = () => b.setAttribute('aria-pressed', String(sfx.enabled));
    sync();
    b.onclick = () => { sfx.enabled = !sfx.enabled; sync(); if (sfx.enabled) sfx.flip(); };
    // right-click the speaker to choose the hover sound
    if (api.hoverMenu) b.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); api.hoverMenu(); });
    b.title = 'Sounds on/off · right-click to choose the hover sound';
  }
  api.onHoverSound((id) => {
    lib.hoverSound = id; sfx.hoverStyle = id;
    if (id !== 'off' && sfx.previewHover) { if (!sfx.enabled) toast('Sounds are off: click the speaker button to hear them'); else sfx.previewHover(); }
  });
  api.onLaunchStatus((s) => { if (viewer && viewer.onStatus) viewer.onStatus(s); });
  async function playKey(key) {
    const g = lib.games.find((x) => x.key === key);
    if (!g || viewer || launching) return;
    let c = [...document.querySelectorAll('.case')].find((x) => x.dataset.key === key);
    if (!c) { filter = 'All'; searchEl.value = ''; renderChips(); render(); c = [...document.querySelectorAll('.case')].find((x) => x.dataset.key === key); }
    if (!c) return;
    await openCase(g, c);
    playFromViewer();
  }
  api.onPlay(playKey);
  window.gameShelfPlay = playKey;

  // "Shop sign name…" (palette menu): a small box to type the name in
  function editShopName() {
    if (document.querySelector('.shop-namer')) return;
    const box = el('div', 'cover-picker shop-namer');
    const card = el('form', 'cp-card');
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Shop sign name');
    card.innerHTML = '<div class="cp-head"><h2>Name your shop</h2></div><p class="cp-foot">Shown on the sign in the 90s Game Store theme. Leave it empty for the default.</p>';
    const row = el('div', 'cp-form');
    const input = el('input'); input.maxLength = 24; input.spellcheck = false; input.placeholder = DEFAULT_SHOP;
    input.value = lib.shopName || '';
    const save = el('button', 'g-btn primary', 'Save'); save.type = 'submit';
    const cancel = el('button', 'g-btn', 'Cancel'); cancel.type = 'button';
    row.append(input, save, cancel);
    card.appendChild(row);
    box.appendChild(card);
    const close = () => { box.classList.remove('on'); window.removeEventListener('keydown', keys, true); setTimeout(() => box.remove(), 300); };
    const keys = (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(); } };
    window.addEventListener('keydown', keys, true);
    cancel.onclick = close;
    box.addEventListener('mousedown', (e) => { if (e.target === box) close(); });
    card.onsubmit = async (e) => { e.preventDefault(); const n = await api.setShopName(input.value); lib.shopName = n; applyShopName(n); close(); };
    document.body.appendChild(box);
    requestAnimationFrame(() => box.classList.add('on'));
    input.focus(); input.select();
  }
  if (api.onShopNameEdit) api.onShopNameEdit(editShopName);
  window.gameShelfShopName = editShopName;

  const ARRANGE_LABEL = { platform: 'Platform', genre: 'Genre', az: 'A–Z', played: 'Most played' };
  function applyCaseStyle(st) {
    const style = ['covers', 'stand', 'spines', 'carts'].includes(st) ? st : 'covers';
    if (document.documentElement.dataset.cases !== style) { document.documentElement.dataset.cases = style; fit = 1; }
    try { localStorage.setItem('gameShelf.cases', style); } catch { /* ignore */ }
  }
  function syncArrange() {
    applyTheme(lib.theme);
    applyShopName(lib.shopName);
    applyCaseStyle(lib.caseStyle);
    if (lib.hoverSound) sfx.hoverStyle = lib.hoverSound;
    const l = $('#arrangeLabel');
    if (l) l.textContent = ARRANGE_LABEL[lib.arrange] || 'Platform';
    if (lib.arrange !== 'genre') return Promise.resolve();
    const done = loadGenres();
    done.then(() => { if (lib.arrange !== 'genre' || !firstDrawn) return; if (viewer) pendingRender = true; else render(); });
    return Promise.race([done, wait(2500)]); // details are usually cached; don't hold the shelf up long
  }
  let firstDrawn = false;
  let pendingRender = false;
  async function load() {
    try {
      lib = await api.getLibrary();
    } catch (e) {
      toast(`Couldn't read your games: ${e.message || e}`);
    }
    await syncArrange();
    if (viewer) { pendingRender = true; return; }
    renderChips(); render();
  }
  api.onLibraryChanged(() => load());

  // ---------- welcome screen, then the shelves drop in ----------
  function greeting() {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return 'Good morning';
    if (h >= 12 && h < 17) return 'Good afternoon';
    if (h >= 17 && h < 22) return 'Good evening';
    return 'Late-night session';
  }

  async function boot() {
    const w = $('#welcome');
    $('#wHello').textContent = greeting();
    const started = performance.now();
    const shop = () => document.documentElement.dataset.theme === 'store';
    if (shop()) sfx.shopFront(); else sfx.welcome();

    // a click or any key skips the rest of the welcome
    let skip;
    const skipped = new Promise((r) => { skip = r; });
    w.addEventListener('click', () => skip());
    const onKey = () => skip();
    document.addEventListener('keydown', onKey);

    try {
      lib = await api.getLibrary();
    } catch (e) {
      toast(`Couldn't read your games: ${e.message || e}`);
    }
    const n = lib.games.length;
    $('#wSub').textContent = n ? `${n} game${n === 1 ? '' : 's'} ready to play` : 'No games found yet';

    const length = reduceMotion() ? 900 : shop() ? 2700 : 2300;
    await Promise.race([wait(Math.max(0, length - (performance.now() - started))), skipped]);
    document.removeEventListener('keydown', onKey);

    await syncArrange();
    const rolling = shop() && !reduceMotion();
    w.classList.add('out');
    if (rolling) { sfx.shutter(); await wait(550); } // unlock, then the cases drop in as it rolls up
    renderChips(); render();
    firstDrawn = true;
    if (window.gameShelfGuide) window.gameShelfGuide.boot(lib);
    setTimeout(() => { if (w.classList.contains('out')) w.remove(); }, rolling ? 2300 : 900);
  }

  // ---------- closing up: the shutter comes back down (refresh, close store) ----------
  let shutting = false;
  const welcome = $('#welcome'), wq = (sel) => welcome.querySelector(sel); // kept after it leaves the page
  async function shutterDown(hello, sub) {
    const w = welcome;
    wq('#wHello').textContent = hello;
    wq('#wSub').textContent = sub;
    w.classList.remove('out');
    w.classList.add('closing');
    if (!w.isConnected) document.body.appendChild(w);
    const store = document.documentElement.dataset.theme === 'store' && !reduceMotion();
    if (store) { if (sfx.shutterDown) sfx.shutterDown(); } else sfx.welcome();
    await wait(store ? 1900 : reduceMotion() ? 400 : 800);
  }
  async function shutterUp() {
    const w = welcome;
    const rolling = document.documentElement.dataset.theme === 'store' && !reduceMotion();
    w.classList.remove('closing');
    void w.offsetWidth; // start the opening from the closed shutter
    w.classList.add('out');
    if (rolling) { sfx.shutter(); await wait(550); }
    firstRender = true;
    renderChips(); render();
    setTimeout(() => { if (w.classList.contains('out')) w.remove(); }, rolling ? 2300 : 900);
  }
  async function refreshStore() {
    if (shutting || !firstDrawn) return;
    shutting = true;
    try {
      await shutterDown('Restocking…', 'Checking for new games');
      const before = lib.games.length;
      try { lib = await api.refreshLibrary(); } catch (e) { toast(`Couldn't read your games: ${e.message || e}`); }
      await syncArrange();
      const n = lib.games.length, d = n - before;
      wq('#wSub').textContent = `${n} game${n === 1 ? '' : 's'} on the shelf${d > 0 ? ` · ${d} new` : d < 0 ? ` · ${-d} gone` : ''}`;
      await wait(900);
      await shutterUp();
    } finally { shutting = false; }
  }
  async function closeStore() {
    if (shutting) return;
    shutting = true;
    await shutterDown('Closed', 'See you next time');
    await wait(500);
    api.quit();
  }
  if (api.onStoreRefresh) { api.onStoreRefresh(refreshStore); api.onStoreClose(closeStore); }

  clock(); setInterval(clock, 10000);
  dust();
  boot();
  api.getInfo().then((info) => {
    if (!info.demo) return;
    const badge = el('div', 'demo-badge', 'Demo · fictional games');
    document.querySelector('.clock').appendChild(badge);
  }).catch(() => {});
  if (PREVIEW) setTimeout(() => toast('This page needs the Game Shelf app: run npm start'), 3400);
  else {
    let seen = false;
    try { seen = localStorage.getItem('gameShelf.welcomed') === '1'; localStorage.setItem('gameShelf.welcomed', '1'); } catch { /* ignore */ }
    if (!seen) setTimeout(() => toast('Click a game to play · right-click for options · Ctrl+Alt+G brings the shelf forward'), 3600);
  }
})();
