// Play Later: a list of games to play next, including ones you don't own yet. Each one shows its
// cover: games already on the shelf use their shelf cover, anything else is looked up on Steam and
// Wikipedia by name (main.js keeps the list in the settings as playLater).
(() => {
  const api = window.shelfAPI;
  const btn = document.querySelector('#laterBtn');
  if (!api || !api.later || !btn) return;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;
  const countEl = btn.querySelector('.later-count');

  let items = [];
  let box = null, grid = null, status = null;

  function toast(msg) {
    const t = document.querySelector('#toast');
    if (!t) return;
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2800);
  }

  async function refresh() {
    try { items = await api.later.get(); } catch { items = []; }
    countEl.textContent = items.length ? String(items.length) : '';
    countEl.hidden = !items.length;
    if (box) draw();
  }

  function coverOf(it) {
    const art = el('div', 'pl-art');
    if (it.cover) {
      const img = new Image(); img.src = api.coverUrl(it.cover, it.coverV); img.alt = ''; img.draggable = false;
      art.appendChild(img);
    } else {
      art.classList.add('gen');
      art.style.setProperty('--hue', hue(it.name));
      if (window.sceneArt) art.innerHTML = window.sceneArt(it.name);
      art.appendChild(el('div', 't', it.name));
      if (!it.owned && !it.noCover && !it.drawn) art.appendChild(el('div', 'pl-finding', 'Finding cover…'));
    }
    return art;
  }

  function draw() {
    grid.innerHTML = '';
    if (!items.length) {
      grid.appendChild(el('p', 'pl-empty', 'Nothing here yet. Type a game above, even one you haven\'t bought, or right-click a game on your shelf → Add to Play Later.'));
      status.textContent = '';
      return;
    }
    const owned = items.filter((x) => x.owned).length;
    status.textContent = `${items.length} game${items.length === 1 ? '' : 's'}`
      + (owned ? ` · ${owned} already on your shelf` : '');
    items.forEach((it, i) => {
      const card = el('div', `pl-item${it.owned ? ' owned' : ''}`);
      card.dataset.id = it.id;
      const cover = coverOf(it);
      if (it.owned) {
        const play = el('button', 'pl-play'); play.type = 'button'; play.title = `Play ${it.name}`;
        play.setAttribute('aria-label', `Play ${it.name}`);
        play.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>';
        play.onclick = () => { close(); if (window.gameShelfPlay) window.gameShelfPlay(it.key); };
        cover.appendChild(play);
      }
      const n = el('div', 'pl-num', String(i + 1));
      cover.appendChild(n);
      const cap = el('div', 'pl-cap');
      cap.appendChild(el('b', '', it.name));
      cap.appendChild(el('small', it.owned ? 'pl-on' : '', it.owned ? `On your shelf${it.platform ? ` · ${it.platform}` : ''}` : (it.noCover ? 'No cover found' : 'Not on your shelf yet')));
      const tools = el('div', 'pl-tools');
      const tool = (label, title, fn, dis) => {
        const b = el('button', 'pl-tool', label); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title);
        b.disabled = !!dis; b.onclick = fn; tools.appendChild(b); return b;
      };
      tool('←', 'Move earlier', () => api.later.move(it.id, -1), i === 0);
      tool('→', 'Move later', () => api.later.move(it.id, 1), i === items.length - 1);
      if (!it.owned && it.noCover) tool('↻', 'Look for a cover again', async () => { it.noCover = false; draw(); await api.later.retryCover(it.id); });
      tool('✕', `Remove ${it.name} from Play Later`, () => api.later.remove(it.id));
      card.append(cover, cap, tools);
      grid.appendChild(card);
    });
  }

  function close() {
    if (!box) return;
    const b = box; box = null;
    b.classList.remove('on');
    setTimeout(() => b.remove(), 300);
  }

  function open() {
    if (box) return;
    box = el('div', 'cover-picker play-later');
    const card = el('div', 'cp-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Play Later');
    const head = el('div', 'cp-head');
    const h = el('h2', '', 'Play Later');
    head.appendChild(h);
    const x = el('button', 'cp-close', '✕'); x.type = 'button'; x.title = 'Close'; x.onclick = close;
    head.appendChild(x);
    const form = el('form', 'cp-form');
    const input = el('input'); input.type = 'search'; input.spellcheck = false;
    input.placeholder = 'Add a game you want to play, e.g. Hollow Knight: Silksong';
    const go = el('button', 'g-btn primary', 'Add'); go.type = 'submit';
    form.append(input, go);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      input.value = '';
      await api.later.add({ name });
    };
    status = el('div', 'cp-status');
    grid = el('div', 'pl-grid');
    const foot = el('p', 'cp-foot', 'Covers come from Steam and Wikipedia. Games already on your shelf get a play button.');
    card.append(head, form, status, grid, foot);
    box.appendChild(card);
    box.addEventListener('mousedown', (e) => { if (e.target === box) close(); });
    box.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
    document.body.appendChild(box);
    requestAnimationFrame(() => box && box.classList.add('on'));
    draw();
    refresh();
    input.focus();
  }

  window.addEventListener('keydown', (e) => {
    if (!box) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  }, true);

  btn.hidden = false;
  btn.onclick = open;
  api.later.onChanged(refresh);
  api.later.onToast(toast);
  refresh();
  window.gameShelfLater = { open, close, refresh };
})();
