// Setup guide: shown the first time Game Shelf runs, and from right-click → Setup guide (or the ?
// button). Step by step it sets where games come from, explains how to add a game, then points at
// each part of the shelf with a spotlight and an arrow.
(() => {
  const api = window.shelfAPI;
  if (!api || !api.setup) return;
  const sfx = window.sfx || { hover: () => {}, flip: () => {} };
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const html = (tag, cls, markup) => { const e = el(tag, cls); e.innerHTML = markup; return e; };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const base = (p) => String(p).split(/[\\/]/).filter(Boolean).pop() || p;
  const visible = (e) => e && !e.hidden && e.getClientRects().length > 0 && e.getBoundingClientRect().width > 0;

  let setup = null;  // current settings from the app
  let found = null;  // games found after "Where are your games?"
  let open = false;
  let steps = [];
  let at = 0;
  let ui = null;
  let follow = null;

  // ---------- steps ----------
  function buildSteps() {
    return [
      {
        id: 'welcome',
        title: 'Welcome to Game Shelf',
        body: () => html('div', '', `
          <p>Your games, on a shelf that lives on your desktop. It sits <b>behind your windows</b>, like a
          wallpaper you can click.</p>
          <p>This short guide sets up where your games come from and shows you around. It takes about a minute.</p>`),
        next: "Let's go",
      },
      {
        id: 'sources',
        title: 'Where are your games?',
        wide: true,
        body: sourcesBody,
        next: 'Find my games',
        beforeNext: applySources,
      },
      {
        id: 'add',
        title: 'Adding a game',
        wide: true,
        body: addBody,
      },
      {
        id: 'case',
        title: 'Pick up a game',
        target: () => [...document.querySelectorAll('.case')].find(visible),
        body: () => html('div', '', `
          <p><b>Hover</b> to lift a case off the shelf. <b>Click</b> to take it out: it turns over to show
          the back cover. Press <b>Play</b> and the case opens while the disc spins up.</p>
          <p><b>Right-click</b> a game to add it to Favourites, change its genre or cover, or hide it.</p>`),
      },
      {
        id: 'search',
        title: 'Search',
        target: () => $('.search'),
        body: () => html('div', '', '<p>Just start typing, anywhere on the shelf, to find a game. <kbd>Esc</kbd> clears it.</p>'),
      },
      {
        id: 'chips',
        title: 'One platform at a time',
        target: () => $('#chips'),
        body: () => html('div', '', '<p>Show only Steam, Xbox, Epic… games. <b>All</b> puts everything back.</p>'),
      },
      {
        id: 'arrange',
        title: 'Arrange your shelves',
        target: () => $('#arrangeBtn'),
        body: () => html('div', '', '<p>Sort shelves by <b>platform</b>, <b>genre</b>, <b>A–Z</b> or <b>most played</b>. Favourites and Recently Played always sit on top.</p>'),
      },
      {
        id: 'later',
        title: 'Play Later',
        target: () => $('#laterBtn'),
        body: () => html('div', '', '<p>Keep a list of games to play next, even ones you don&rsquo;t own yet. Type a name and its cover is found for you. Games already on your shelf get a play button.</p>'),
      },
      {
        id: 'theme',
        title: 'Pick a style',
        target: () => $('#themeBtn'),
        body: () => html('div', '', '<p>Looks for your shelves: the <b>90s Game Store</b> (signs, price stickers, neon), <b>Walnut</b>, <b>Oak</b>, <b>Midnight</b>, <b>Neon</b>, <b>Glass</b>, and three retro ones: <b>Arcade</b>, <b>Game Boy</b> and <b>VHS</b>. You can also show games on a <b>tiered display stand</b>, as <b>spines</b> or as <b>cartridges</b>.</p>'),
      },
      {
        id: 'sound',
        title: 'Sounds',
        target: () => $('#soundBtn'),
        body: () => html('div', '', '<p>Click to turn the case sounds on or off. <b>Right-click</b> to choose the sound you hear when you hover over a game.</p>'),
      },
      {
        id: 'desk',
        title: 'Reach your desktop files',
        target: () => $('#deskBtn'),
        body: () => html('div', '', '<p>The shelf covers your desktop icons. This button hides it so you can get to them. The tray icon brings it back.</p>'),
      },
      {
        id: 'tray',
        title: 'Find it any time',
        target: () => ({ left: innerWidth - 150, top: innerHeight - 4, width: 120, height: 4, edge: true }),
        body: () => html('div', '', `
          <p>Game Shelf stays <b>behind your windows</b>. To see it:</p>
          <ul>
            <li>Press <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>G</kbd> to bring it to the front, or minimise your windows.</li>
            <li>Click its icon in the <b>system tray</b>, next to the clock (it may be under the <b>^</b> arrow).</li>
            <li>Right-click the tray icon for every option, including <b>Quit</b>.</li>
          </ul>`),
      },
      {
        id: 'finish',
        title: 'Last touches',
        wide: true,
        body: finishBody,
        next: 'Start playing',
      },
    ];
  }

  // Step 2: folders, desktop, launchers.
  function sourcesBody() {
    const box = el('div', 'g-sources');
    box.appendChild(html('p', '', 'Choose any mix. You can change this later from right-click → <b>Setup guide</b>.'));

    const folderOn = setup.useFolder !== false;
    const opt = (key, on, title, desc) => {
      const row = el('label', 'g-opt');
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = on; cb.dataset.key = key;
      cb.onchange = () => { setup[key] = cb.checked; row.classList.toggle('on', cb.checked); if (key === 'useFolder') render(); };
      row.classList.toggle('on', on);
      const txt = el('div', 'g-opt-text');
      txt.append(el('b', '', title), html('small', '', desc));
      row.append(cb, el('span', 'g-check'), txt);
      return row;
    };

    const folderRow = opt('useFolder', folderOn, 'A folder of game shortcuts',
      '<span class="g-tag">Recommended</span> Put a shortcut for each game in one folder. You decide exactly what is on the shelf.');
    box.appendChild(folderRow);
    if (folderOn) {
      const folders = el('div', 'g-folders');
      for (const f of setup.folders) {
        const chip = el('div', 'g-folder');
        chip.title = f;
        chip.append(el('span', 'g-folder-icon', '📁'), el('span', 'g-folder-path', f));
        const x = el('button', 'g-x', '✕'); x.type = 'button'; x.title = 'Remove this folder';
        x.onclick = (e) => { e.preventDefault(); setup.folders = setup.folders.filter((p) => p !== f); render(); };
        chip.appendChild(x);
        folders.appendChild(chip);
      }
      const btns = el('div', 'g-row');
      const choose = el('button', 'g-btn', setup.folders.length ? 'Add another folder…' : 'Choose folder…'); choose.type = 'button';
      choose.onclick = async (e) => {
        e.preventDefault();
        const p = await api.setup.chooseFolder();
        if (p && !setup.folders.includes(p)) setup.folders.push(p);
        render();
      };
      btns.appendChild(choose);
      if (!setup.folders.includes(setup.desktopGames)) {
        const make = el('button', 'g-btn', 'Make a "Games" folder on my desktop'); make.type = 'button';
        make.onclick = async (e) => {
          e.preventDefault();
          const p = await api.setup.makeGamesFolder();
          if (p && !setup.folders.includes(p)) setup.folders.push(p);
          render();
        };
        btns.appendChild(make);
      }
      folders.appendChild(btns);
      box.appendChild(folders);
    }
    box.appendChild(opt('scanDesktop', setup.scanDesktop, 'Game shortcuts on my desktop',
      'Any game shortcut lying loose on your desktop (non-games like browsers are left out).'));
    box.appendChild(opt('scanLaunchers', setup.scanLaunchers, 'Games installed through launchers',
      'Finds games from <b>Steam</b>, <b>Epic Games</b>, <b>Ubisoft Connect</b> and <b>Xbox / Game Pass</b> automatically, even without shortcuts.'));
    box.appendChild(el('div', 'g-status'));
    return box;
  }

  async function applySources() {
    const status = ui.card.querySelector('.g-status');
    const folders = setup.useFolder === false ? [] : setup.folders;
    if (!folders.length && !setup.scanDesktop && !setup.scanLaunchers) {
      status.textContent = setup.useFolder === false
        ? 'Tick at least one option so Game Shelf knows where to look.'
        : 'Choose a folder, or tick at least one other option.';
      status.className = 'g-status warn';
      return false;
    }
    status.textContent = 'Looking for your games…';
    status.className = 'g-status busy';
    const r = await api.setup.apply({ folders, scanDesktop: setup.scanDesktop, scanLaunchers: setup.scanLaunchers });
    found = r.games;
    setup.folders = folders;
    return true;
  }

  // Step 3: how to put a game on the shelf.
  function addBody() {
    const box = el('div', 'g-add');
    const n = found ?? setup.games;
    box.appendChild(html('div', `g-count ${n ? '' : 'none'}`, n
      ? `<b>${n}</b> game${n === 1 ? '' : 's'} on your shelf so far.`
      : 'No games found yet. That\'s fine: here\'s how to add them.'));
    const folder = setup.folders[0];
    const where = folder ? `the <b>${esc(base(folder))}</b> folder` : 'your desktop';
    const ol = el('ol', 'g-steps');
    ol.append(
      html('li', '', `<b>Get a shortcut for the game.</b> Most games put one on the desktop when they install. Or make one:
        <ul>
          <li><b>Steam:</b> right-click the game in your library → <i>Manage</i> → <i>Add desktop shortcut</i>.</li>
          <li><b>Epic, Ubisoft, EA, Xbox:</b> their launchers can create a desktop shortcut too.</li>
          <li><b>Any .exe:</b> right-click it → <i>Show more options</i> → <i>Create shortcut</i>.</li>
        </ul>`),
      html('li', '', `<b>Drag the shortcut into ${where}.</b> It shows up on the shelf within a couple of seconds.`),
      html('li', '', '<b>That\'s it.</b> Cover art, back covers and genres are found automatically. If one looks wrong, right-click the game → <i>Choose the right game…</i>'),
    );
    box.appendChild(ol);
    if (folder) {
      const b = el('button', 'g-btn', `Open the ${base(folder)} folder`); b.type = 'button';
      b.onclick = () => api.setup.openFolder(folder);
      box.appendChild(b);
    }
    return box;
  }

  // Last step: monitor, Start with Windows.
  function finishBody() {
    const box = el('div', 'g-finish');
    if (setup.displays.length > 1) {
      box.appendChild(html('p', 'g-label', '<b>Which screen should the shelf live on?</b>'));
      const row = el('div', 'g-row');
      for (const d of setup.displays) {
        const b = el('button', `g-btn screen ${d.current ? 'on' : ''}`); b.type = 'button';
        b.append(el('b', '', d.label), el('small', '', d.size));
        b.onclick = async () => { setup.displays = await api.setup.setDisplay(d.id); render(); };
        row.appendChild(b);
      }
      box.appendChild(row);
    }
    if (setup.autostart !== null) {
      const row = el('label', `g-opt ${setup.autostart ? 'on' : ''}`);
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = !!setup.autostart;
      cb.onchange = async () => { setup.autostart = await api.setup.setAutostart(cb.checked); row.classList.toggle('on', !!setup.autostart); };
      const txt = el('div', 'g-opt-text');
      txt.append(el('b', '', 'Start with Windows'), html('small', '', 'Your shelf is ready on the desktop every time you sign in.'));
      row.append(cb, el('span', 'g-check'), txt);
      box.appendChild(row);
    }
    box.appendChild(html('p', 'g-note', 'You can open this guide again any time: right-click the shelf → <b>Setup guide</b>, or the <b>?</b> button.'));
    return box;
  }

  // ---------- drawing ----------
  function targetRect(step) {
    if (!step.target) return null;
    const t = step.target();
    if (!t) return null;
    if (t.edge) return t;
    if (!visible(t)) return null;
    const r = t.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  function render() {
    if (!open) return;
    const step = steps[at];
    const card = ui.card;
    card.innerHTML = '';
    card.classList.toggle('wide', !!step.wide);
    const shown = steps.filter((s) => !s.target || targetRect(s));
    const idx = shown.indexOf(step);
    const head = el('div', 'g-head');
    head.append(el('span', 'g-kicker', `Setup guide · ${idx + 1} of ${shown.length}`));
    const skip = el('button', 'g-skip', 'Skip guide'); skip.type = 'button'; skip.onclick = () => finish();
    head.appendChild(skip);
    card.append(head, el('h2', '', step.title));
    const body = el('div', 'g-body'); body.appendChild(step.body()); card.appendChild(body);

    const dots = el('div', 'g-dots');
    shown.forEach((s, i) => dots.appendChild(el('i', i === idx ? 'on' : i < idx ? 'done' : '')));
    const nav = el('div', 'g-nav');
    nav.appendChild(dots);
    if (at > 0) { const back = el('button', 'g-btn', 'Back'); back.type = 'button'; back.onclick = () => go(-1); nav.appendChild(back); }
    const next = el('button', 'g-btn primary', step.next || (at === steps.length - 1 ? 'Done' : 'Next')); next.type = 'button';
    next.onclick = async () => {
      if (step.beforeNext) {
        next.disabled = true;
        const ok = await step.beforeNext();
        next.disabled = false;
        if (!ok) return;
      }
      go(1);
    };
    nav.appendChild(next);
    card.appendChild(nav);
    place();
    requestAnimationFrame(() => next.focus({ preventScroll: true }));
  }

  // Position the spotlight, the card and the arrow for the current step.
  function place() {
    if (!open) return;
    const step = steps[at];
    const r = targetRect(step);
    const { hole, card, arrow } = ui;
    const M = 24;
    if (!r) {
      ui.root.classList.add('centred');
      hole.style.display = 'none';
      arrow.innerHTML = '';
      card.style.left = `${Math.max(M, (innerWidth - card.offsetWidth) / 2)}px`;
      card.style.top = `${Math.max(M, (innerHeight - card.offsetHeight) / 2)}px`;
      return;
    }
    ui.root.classList.toggle('centred', !!r.edge); // the tray step dims the whole shelf
    const pad = r.edge ? 0 : 10;
    const h = { left: r.left - pad, top: r.top - pad, width: r.width + pad * 2, height: r.height + pad * 2 };
    hole.style.display = r.edge ? 'none' : 'block';
    Object.assign(hole.style, { left: `${h.left}px`, top: `${h.top}px`, width: `${h.width}px`, height: `${h.height}px` });

    // Card: in the roomiest direction from the target, kept on screen, with a gap for the arrow.
    const cw = card.offsetWidth, ch = card.offsetHeight, gap = 90;
    const space = { below: innerHeight - (h.top + h.height), above: h.top, left: h.left, right: innerWidth - (h.left + h.width) };
    let x, y;
    if (r.edge) { x = innerWidth - cw - 120; y = innerHeight - ch - 150; }
    else if (space.below >= ch + gap + M) { y = h.top + h.height + gap; x = h.left + h.width / 2 - cw / 2 - 160; }
    else if (space.left >= cw + gap + M) { x = h.left - cw - gap; y = h.top + h.height / 2 - ch / 2 + 60; }
    else if (space.right >= cw + gap + M) { x = h.left + h.width + gap; y = h.top + h.height / 2 - ch / 2; }
    else { y = h.top - ch - gap; x = h.left + h.width / 2 - cw / 2; }
    x = Math.min(Math.max(M, x), innerWidth - cw - M);
    y = Math.min(Math.max(M, y), innerHeight - ch - M);
    card.style.left = `${x}px`; card.style.top = `${y}px`;

    // Arrow: from the card edge nearest the target to the edge of the spotlight, gently curved.
    const c = { x: x + cw / 2, y: y + ch / 2 };
    const t = { x: h.left + h.width / 2, y: h.top + h.height / 2 };
    const edgePoint = (box, from, inset) => {
      const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
      const dx = from.x - cx, dy = from.y - cy;
      const sx = dx === 0 ? Infinity : (box.width / 2 + inset) / Math.abs(dx);
      const sy = dy === 0 ? Infinity : (box.height / 2 + inset) / Math.abs(dy);
      const s = Math.min(sx, sy);
      return { x: cx + dx * s, y: cy + dy * s };
    };
    const start = edgePoint({ left: x, top: y, width: cw, height: ch }, t, 10);
    const end = r.edge ? { x: t.x + 40, y: innerHeight - 10 } : edgePoint(h, c, 10);
    const mx = (start.x + end.x) / 2, my = (start.y + end.y) / 2;
    const dx = end.x - start.x, dy = end.y - start.y, len = Math.hypot(dx, dy) || 1;
    const bend = Math.min(80, len * 0.25);
    const q = { x: mx - (dy / len) * bend, y: my + (dx / len) * bend };
    arrow.innerHTML = `
      <defs><marker id="gHead" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0,0 L10,5 L0,10 z" fill="var(--g-accent)"/></marker></defs>
      <path class="g-arrow-glow" d="M${start.x},${start.y} Q${q.x},${q.y} ${end.x},${end.y}"/>
      <path class="g-arrow-line" d="M${start.x},${start.y} Q${q.x},${q.y} ${end.x},${end.y}" marker-end="url(#gHead)"/>`;
  }

  function go(d) {
    let i = at + d;
    // Steps that point at something not on screen (no games yet, a hidden button) are skipped.
    while (i > 0 && i < steps.length - 1 && steps[i].target && !targetRect(steps[i])) i += d;
    if (i < 0) return;
    if (i >= steps.length) { finish(); return; }
    at = i;
    sfx.hover(0);
    ui.card.classList.remove('in'); void ui.card.offsetWidth; ui.card.classList.add('in');
    render();
  }

  // ---------- open / close ----------
  async function start() {
    if (open) { render(); return; }
    try { setup = await api.setup.get(); } catch { return; }
    setup.useFolder = true;
    // close an open case first so nothing sits on top of the guide (before the guide takes the keys)
    if (document.querySelector('.viewer')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    found = null;
    steps = buildSteps();
    at = 0;
    open = true;
    const root = el('div', 'guide centred');
    const shade = el('div', 'g-shade');
    const hole = el('div', 'g-hole');
    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrow.setAttribute('class', 'g-arrow');
    const card = el('div', 'g-card in');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Setup guide');
    root.append(shade, hole, arrow, card);
    root.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
    document.body.appendChild(root);
    ui = { root, hole, arrow, card };
    requestAnimationFrame(() => root.classList.add('on'));
    api.setup.start();
    render();
    follow = setInterval(place, 400); // shelves re-render while games are found; keep the arrow on target
  }

  function finish() {
    if (!open) return;
    open = false;
    clearInterval(follow);
    api.setup.done();
    const root = ui.root;
    root.classList.remove('on');
    setTimeout(() => root.remove(), 400);
    ui = null;
  }

  // Keys go to the guide while it's open (so typing doesn't start a search behind it).
  window.addEventListener('keydown', (e) => {
    if (!open) return;
    if (e.target && e.target.closest && e.target.closest('.guide') && e.key === ' ') return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); finish(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); ui.card.querySelector('.g-btn.primary')?.click(); }
    else if (e.key === 'ArrowLeft' && at > 0) { e.preventDefault(); go(-1); }
  }, true);
  addEventListener('resize', () => { if (open) place(); });
  api.onShowGuide(() => start());

  window.gameShelfGuide = {
    start,
    get open() { return open; },
    get step() { return open ? steps[at].id : null; },
    next() { ui?.card.querySelector('.g-btn.primary')?.click(); },
    // shelf.js calls this once the shelves are on screen
    async boot(lib) {
      let info = {};
      try { info = await api.getInfo(); } catch { /* ignore */ }
      if (!lib.onboarded && !info.demo && !info.noGuide) setTimeout(start, 900);
    },
  };
})();
