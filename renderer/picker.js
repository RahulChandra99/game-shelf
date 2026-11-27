// "Choose the right game…": search Steam and Wikipedia by name, show the matching covers, and use
// the one the player clicks. The choice is remembered for that game (steamIds / wikipedia in the
// settings), so the back cover follows it too.
(() => {
  const api = window.shelfAPI;
  if (!api || !api.coverSearch) return;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  let toastTimer;
  function toast(msg, ms = 4200) {
    const t = document.querySelector('#toast');
    if (!t) return;
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms);
  }
  api.onCoverStatus((s) => toast(s.text, s.done ? 5200 : 20000));

  let box = null;
  let searchId = 0;

  function close() {
    if (!box) return;
    const b = box; box = null;
    b.classList.remove('on');
    setTimeout(() => b.remove(), 300);
  }

  async function search(term, grid, status) {
    const id = ++searchId;
    grid.innerHTML = '';
    status.textContent = `Searching Steam and Wikipedia for "${term}"…`;
    status.className = 'cp-status busy';
    let results = [];
    try { results = await api.coverSearch(term); } catch { /* shown below */ }
    if (id !== searchId || !box) return;
    if (!results.length) {
      status.textContent = 'Nothing found. Try a shorter name, or the name exactly as the store shows it.';
      status.className = 'cp-status warn';
      return;
    }
    status.textContent = 'Click the right one.';
    status.className = 'cp-status';
    for (const r of results) {
      const b = el('button', 'cp-item'); b.type = 'button';
      const img = new Image(); img.src = r.img; img.alt = ''; img.draggable = false;
      const cap = el('div', 'cp-cap');
      cap.append(el('b', '', r.name), el('small', `cp-src ${r.source}`, r.source === 'steam' ? 'Steam' : 'Wikipedia'));
      if (r.note) cap.appendChild(el('small', 'cp-note', r.note));
      b.append(img, cap);
      b.onclick = async () => {
        for (const x of grid.querySelectorAll('.cp-item')) x.disabled = true;
        b.classList.add('picked');
        status.textContent = `Using ${r.name}…`;
        status.className = 'cp-status busy';
        let res = { ok: false };
        try { res = await api.coverPick(box.dataset.key, { source: r.source, id: r.id }); } catch { /* shown below */ }
        close();
        toast(res.ok ? `Cover updated. The back cover now comes from ${r.source === 'steam' ? 'Steam' : 'Wikipedia'} too.`
          : 'That cover couldn\'t be downloaded. Try another one, or right-click → Use my own image…');
      };
      grid.appendChild(b);
    }
  }

  async function open(key) {
    let lib = null;
    try { lib = await api.getLibrary(); } catch { return; }
    const g = (lib.games || []).find((x) => x.key === key);
    if (!g) return;
    close();
    box = el('div', 'cover-picker');
    box.dataset.key = key;
    const card = el('div', 'cp-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', `Choose the cover for ${g.name}`);
    const head = el('div', 'cp-head');
    head.appendChild(el('h2', '', `Which game is "${g.name}"?`));
    const x = el('button', 'cp-close', '✕'); x.type = 'button'; x.title = 'Close'; x.onclick = close;
    head.appendChild(x);
    const form = el('form', 'cp-form');
    const input = el('input'); input.type = 'search'; input.value = g.name; input.spellcheck = false; input.placeholder = 'Game name';
    const go = el('button', 'g-btn primary', 'Search'); go.type = 'submit';
    form.append(input, go);
    const status = el('div', 'cp-status');
    const grid = el('div', 'cp-grid');
    const foot = el('p', 'cp-foot', 'Covers come from the Steam store and Wikipedia. Your pick is remembered for this game. Have your own picture? Right-click the game → Use my own image…');
    form.onsubmit = (e) => { e.preventDefault(); const q = input.value.trim(); if (q) search(q, grid, status); };
    card.append(head, form, status, grid, foot);
    box.appendChild(card);
    box.addEventListener('mousedown', (e) => { if (e.target === box) close(); });
    box.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
    document.body.appendChild(box);
    requestAnimationFrame(() => box && box.classList.add('on'));
    input.focus(); input.select();
    search(g.name, grid, status);
  }

  // Typing goes into the picker's search box, not the shelf's.
  window.addEventListener('keydown', (e) => {
    if (!box) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  }, true);

  api.onCoverPicker((key) => open(key));
  window.gameShelfPicker = { open, close, get open_() { return !!box; } };
})();
