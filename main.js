// Game Shelf: a full-screen window that lives at the bottom of the window stack, so it acts as
// your desktop. Games come from desktop shortcuts (plus any extra folders you list) and from the
// Steam, Epic, Ubisoft Connect and Xbox launchers, and launch through the same route.
//
// Your settings and caches live in %APPDATA%\Game Shelf (config.json, covers\), never in the
// project folder, so the code can be shared and updated freely.
const {
  app, BrowserWindow, ipcMain, shell, screen, Tray, Menu, dialog, globalShortcut, nativeImage, protocol, net,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const { spawn, execFile } = require('child_process');
const { scanLibrary, setCustomCover, resetCover, steamCandidates, steamSearch, download: steamDownload, slug } = require('./lib/library');
const { wikiCandidates, wikiCover } = require('./lib/wiki');
const { GENRE_NAMES } = require('./lib/genres');
const { getDetails } = require('./lib/details');
const demo = require('./lib/demo');

const ROOT = __dirname;
const HOTKEY = 'Control+Alt+G';
const DEMO = process.argv.includes('--demo') || !!process.env.GAME_SHELF_DEMO;
const SELFTEST = process.env.GAME_SHELF_SELFTEST;          // <png path>: check the real shelf, then quit
const SCREENSHOTS = process.env.GAME_SHELF_SCREENSHOTS;    // <folder>: capture README screenshots, then quit

app.setName('Game Shelf');
// The demo keeps its own throwaway data folder, so it never touches (or locks out) your real shelf.
if (DEMO) app.setPath('userData', path.join(os.tmpdir(), 'game-shelf-demo'));

const DATA = app.getPath('userData');
const CONFIG = path.join(DATA, 'config.json');
const COVERS = path.join(DATA, 'covers');
const CACHE = path.join(COVERS, 'library-cache.json'); // last scan, so the shelf shows instantly
const DEFAULT_CONFIG = path.join(ROOT, 'config.default.json');

// ---------- start with Windows ----------
const loginOpts = {
  name: 'Game Shelf', // the name Windows shows in its startup list
  ...(app.isPackaged ? {} : { path: process.execPath, args: [path.resolve(ROOT)] }),
};

// GAME_SHELF_AUTOSTART=on|off: only switch "Start with Windows", then exit (works while the shelf runs).
if (process.env.GAME_SHELF_AUTOSTART) {
  app.whenReady().then(() => {
    app.setLoginItemSettings({ openAtLogin: process.env.GAME_SHELF_AUTOSTART === 'on', ...loginOpts });
    console.log('AUTOSTART ' + JSON.stringify(app.getLoginItemSettings(loginOpts).openAtLogin));
    app.quit();
  });
  return;
}

if (!app.requestSingleInstanceLock()) { app.quit(); return; }

// Covers and screenshots are served to the page from the data folder through shelf-asset://.
protocol.registerSchemesAsPrivileged([{ scheme: 'shelf-asset', privileges: { standard: true, secure: true } }]);

// ---------- data folder ----------
function ensureData() {
  fs.mkdirSync(DATA, { recursive: true });
  if (DEMO) { fs.copyFileSync(DEFAULT_CONFIG, CONFIG); return; }
  // Older versions kept config.json and covers\ inside the project folder: move them over once.
  const legacyConfig = path.join(ROOT, 'config.json');
  const legacyCovers = path.join(ROOT, 'covers');
  if (!fs.existsSync(CONFIG)) {
    if (fs.existsSync(legacyConfig)) fs.renameSync(legacyConfig, CONFIG);
    else fs.copyFileSync(DEFAULT_CONFIG, CONFIG);
  }
  if (!fs.existsSync(COVERS) && fs.existsSync(legacyCovers)) fs.renameSync(legacyCovers, COVERS);
  fs.mkdirSync(COVERS, { recursive: true });
}

function readConfig() {
  const defaults = JSON.parse(fs.readFileSync(DEFAULT_CONFIG, 'utf8'));
  try { return { ...defaults, ...JSON.parse(fs.readFileSync(CONFIG, 'utf8')) }; } catch { return defaults; }
}
function editConfig(fn) {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { /* start fresh */ }
  fn(cfg);
  fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2) + '\n');
}

// "%DESKTOP%\\Games" or "%USERPROFILE%\\Games" → real paths.
function expandFolder(p) {
  return p.replace(/%DESKTOP%/gi, app.getPath('desktop'))
    .replace(/%([^%]+)%/g, (m, name) => process.env[name] ?? m);
}
const shortcutFolders = () => (readConfig().shortcutFolders || []).map(expandFolder);

let win = null;
let tray = null;
let library = { games: [], shelfOrder: [] };
let scanning = null;
let initialScanDone = false;
let quitting = false;
let peeking = false;
let guiding = false; // the setup guide is open

// ---------- keep the window under every other window ----------
let SetWindowPos = null;
let GetForegroundWindow = null;
let GetWindowThreadProcessId = null;
try {
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  SetWindowPos = user32.func('bool __stdcall SetWindowPos(intptr_t hWnd, intptr_t hWndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)');
  GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
  GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hWnd, _Out_ uint32_t *pid)');
} catch (e) {
  console.warn('Desktop pinning unavailable:', e.message);
}
const HWND_BOTTOM = 1;
const SWP_NOSIZE_NOMOVE_NOACTIVATE = 0x0001 | 0x0002 | 0x0010;
const WM_WINDOWPOSCHANGED = 0x0047;
let hwnd = 0;
let lastSink = 0;

const alive = () => win && !win.isDestroyed();

function sink() {
  if (!SetWindowPos || !alive() || quitting || peeking || !win.isVisible()) return;
  lastSink = Date.now();
  SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOSIZE_NOMOVE_NOACTIVATE);
}

// Bring the shelf in front of everything until you click away or launch a game.
function peek() {
  if (!win) return;
  peeking = true;
  if (!win.isVisible()) win.show();
  win.setAlwaysOnTop(true);
  win.focus();
}
function endPeek() {
  if (!peeking || !alive()) return;
  peeking = false;
  win.setAlwaysOnTop(false);
  sink();
}
function hideShelf() { endPeek(); win.hide(); updateTray(); }
function showShelf() { win.showInactive(); sink(); updateTray(); }
function quit() { quitting = true; app.quit(); }

// ---------- which monitor ----------
// config.display: "primary", "secondary" (first non-primary monitor), or a display id.
function targetDisplay() {
  const all = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const want = readConfig().display ?? 'primary';
  if (want === 'secondary') return all.find((d) => d.id !== primary.id) || primary;
  if (typeof want === 'number') return all.find((d) => d.id === want) || primary;
  return primary;
}
function fitToScreen() {
  if (!alive()) return;
  const area = targetDisplay().workArea;
  // Twice: moving between monitors with different scaling can mis-size the first call.
  win.setBounds(area);
  win.setBounds(area);
  sink();
}
function displayMenu() {
  const primary = screen.getPrimaryDisplay();
  const current = targetDisplay().id;
  // Leftmost monitor first, so the order matches how they sit on the desk.
  return [...screen.getAllDisplays()].sort((a, b) => a.bounds.x - b.bounds.x).map((d, i) => ({
    label: `Screen ${i + 1}${d.id === primary.id ? ' (main)' : ''}: ${d.size.width}×${d.size.height}`,
    type: 'radio',
    checked: d.id === current,
    click: () => {
      editConfig((c) => { c.display = d.id === primary.id ? 'primary' : d.id; });
      fitToScreen();
      updateTray();
    },
  }));
}

// ---------- library ----------
function rescan() {
  if (DEMO) { library = demo.library(); initialScanDone = true; return Promise.resolve(library); }
  if (scanning) return scanning;
  const t0 = Date.now();
  scanning = scanLibrary({ configPath: CONFIG, coversDir: COVERS, shortcutFolders: shortcutFolders(), log: (m) => console.log(m) })
    .then((lib) => {
      console.log(`Scanned ${lib.games.length} games in ${Date.now() - t0} ms`);
      const changed = JSON.stringify(lib) !== JSON.stringify(library);
      library = lib;
      if (changed) {
        try { fs.writeFileSync(CACHE, JSON.stringify(lib)); } catch { /* ignore */ }
        if (initialScanDone && alive()) win.webContents.send('library-changed');
      }
      initialScanDone = true;
      return lib;
    })
    .catch((e) => { console.error('Scan failed:', e); return library; })
    .finally(() => { scanning = null; });
  return scanning;
}

let watchers = [];
function watchFolders() {
  for (const w of watchers) { try { w.close(); } catch { /* already closed */ } }
  watchers = [];
  const desk = readConfig().scanDesktop !== false
    ? [app.getPath('desktop'), path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop')] : [];
  const dirs = [...desk, ...shortcutFolders()];
  let t;
  for (const d of new Set(dirs)) {
    try {
      watchers.push(fs.watch(d, (_ev, name) => {
        if (name && !/\.(lnk|url)$/i.test(name)) return;
        clearTimeout(t); t = setTimeout(rescan, 1500);
      }));
    } catch { /* folder may not exist */ }
  }
}

const startsWithWindows = () => app.getLoginItemSettings(loginOpts).openAtLogin;
function setStartsWithWindows(on) {
  app.setLoginItemSettings({ openAtLogin: on, ...loginOpts });
  updateTray();
}

// ---------- tray + menus ----------
function trayIcon() {
  const img = nativeImage.createFromPath(path.join(ROOT, 'assets', 'icon.png'));
  if (!img.isEmpty()) return img.resize({ width: 32, height: 32, quality: 'best' });
  const S = 32, buf = Buffer.alloc(S * S * 4); // fallback: draw a tiny shelf
  const rect = (x0, y0, x1, y1, [r, g, b]) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * S + x) * 4; buf[i] = b; buf[i + 1] = g; buf[i + 2] = r; buf[i + 3] = 255;
    }
  };
  rect(4, 7, 11, 25, [90, 169, 230]); rect(12, 10, 19, 25, [226, 80, 127]);
  rect(20, 5, 27, 25, [255, 138, 61]); rect(2, 25, 30, 29, [160, 108, 68]);
  return nativeImage.createFromBitmap(buf, { width: S, height: S });
}

// Shared by the tray menu and right-clicking empty space on the shelf.
function settingsItems() {
  return [
    { label: 'Setup guide…', click: () => showGuide() },
    { label: 'Show on screen', submenu: displayMenu() },
    { type: 'separator' },
    ...(DEMO ? [] : [
      { label: 'Start with Windows', type: 'checkbox', checked: startsWithWindows(), click: (i) => setStartsWithWindows(i.checked) },
      { label: 'Open settings file', click: () => shell.openPath(CONFIG) },
      { label: 'Open data folder', click: () => shell.openPath(DATA) },
      { type: 'separator' },
    ]),
    { label: 'Quit Game Shelf', click: quit },
  ];
}

function updateTray() {
  if (!tray || tray.isDestroyed() || !alive()) return;
  const visible = win.isVisible();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: visible ? 'Bring shelf to front' : 'Show Game Shelf', click: () => (visible ? peek() : showShelf()) },
    { label: 'Hide shelf (show desktop files)', enabled: !!visible, click: hideShelf },
    { label: 'Refresh games', click: () => refreshStore() },
    ...settingsItems(),
  ]));
}

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    ...targetDisplay().workArea,
    frame: false,
    show: false,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#0b0806',
    title: DEMO ? 'Game Shelf (demo)' : 'Game Shelf',
    icon: path.join(ROOT, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: 'no-user-gesture-required', // hover sounds work before the first click
      backgroundThrottling: !(SELFTEST || SCREENSHOTS), // pause rendering while covered by games
    },
  });

  const h = win.getNativeWindowHandle();
  hwnd = Number(h.length >= 8 ? h.readBigUInt64LE(0) : h.readUInt32LE(0));
  // Whenever Windows raises us (e.g. after a click), drop back to the bottom.
  win.hookWindowMessage(WM_WINDOWPOSCHANGED, () => {
    if (quitting || peeking || Date.now() - lastSink < 250) return;
    setImmediate(sink);
  });
  win.on('closed', () => { win = null; });

  win.on('blur', () => { if (!guiding) endPeek(); });
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); hideShelf(); } });
  win.on('show', () => updateTray());
  win.on('hide', () => updateTray());
  win.once('ready-to-show', () => { win.showInactive(); fitToScreen(); updateTray(); });

  // Never let the shelf navigate away or open new windows.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.loadFile(path.join(ROOT, 'renderer', 'index.html'));
  if (SELFTEST) selfTest();
  if (SCREENSHOTS) screenshotTour();
}

// ---------- automated checks ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const js = (code, gesture = false) => win.webContents.executeJavaScript(code, gesture);
async function capture(file, width = 0) {
  let img = await win.webContents.capturePage();
  if (width && img.getSize().width > width) img = img.resize({ width, quality: 'best' });
  fs.writeFileSync(file, img.toPNG());
}
async function hoverCases(count) {
  const points = await js(`[...document.querySelectorAll('.case')].slice(0, ${count})
    .map((c) => { const r = c.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })`);
  for (const [x, y] of points) { win.webContents.sendInputEvent({ type: 'mouseMove', x, y }); await sleep(150); }
  return points;
}

// GAME_SHELF_SELFTEST=<png path>: load, report state + screenshots, then quit (never launches a game).
// GAME_SHELF_SELFTEST_OPEN=<game key>: also open that game's case and check its back cover.
function selfTest() {
  const errors = [];
  win.webContents.on('console-message', (e) => { if (e.level !== 'info' && e.level !== 'debug') errors.push(`${e.level}: ${e.message}`); });
  win.webContents.once('did-finish-load', async () => {
    await sleep(1700);
    await capture(SELFTEST.replace(/\.png$/i, '-welcome.png'));
    const welcomeText = await js(`[document.querySelector('#wHello')?.textContent, document.querySelector('#wSub')?.textContent]`);
    await sleep(4300);
    const state = await js(`({
      welcomeText: ${JSON.stringify(welcomeText)},
      welcomeGone: !document.querySelector('#welcome'),
      soundsAtLoad: window.sfx ? window.sfx.played : null,
      cases: document.querySelectorAll('.case').length,
      coversLoaded: [...document.querySelectorAll('.art img')].filter((i) => i.complete && i.naturalWidth > 0).length,
      coverImgs: document.querySelectorAll('.art img').length,
      shelves: [...document.querySelectorAll('.shelf')].map((s) => [...s.querySelectorAll('.tag')].map((t) => t.textContent).join(' | ')),
      fitsScreen: document.documentElement.scrollHeight <= innerHeight + 1,
    })`);
    await capture(SELFTEST);
    if (process.env.GAME_SHELF_SELFTEST_THEMES) { // one screenshot per theme
      for (const [id] of THEMES) {
        await js(`document.documentElement.dataset.theme = ${JSON.stringify(id)}`);
        await sleep(400);
        await capture(SELFTEST.replace(/\.png$/i, `-theme-${id}.png`));
      }
      await js(`document.documentElement.dataset.theme = ${JSON.stringify(readConfig().theme || 'store')}`);
    }
    if (process.env.GAME_SHELF_SELFTEST_SOUNDS) { // play every hover style once
      for (const [id] of HOVER_SOUNDS) {
        await js(`window.sfx.hoverStyle = ${JSON.stringify(id)}; window.sfx.previewHover()`);
        await sleep(450);
      }
      state.hoverStyles = await js(`window.sfx.played.hover || 0`);
      await js(`window.sfx.hoverStyle = ${JSON.stringify(readConfig().hoverSound || 'shelf')}`);
    }
    await hoverCases(5);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
    state.hover = await js(`({ audio: window.sfx.state, played: window.sfx.played })`);
    if (process.env.GAME_SHELF_SELFTEST_STORE) {
      // Refresh games: the shutter comes down, the library is rescanned, then it rolls back up.
      refreshStore();
      await sleep(1000); await capture(SELFTEST.replace(/\.png$/i, '-refresh-closing.png'));
      await sleep(1300);
      state.refresh = { closed: await js(`!!document.querySelector('#welcome.closing')`), note: await js(`document.querySelector('#wHello').textContent + ' / ' + document.querySelector('#wSub').textContent`) };
      await capture(SELFTEST.replace(/\.png$/i, '-refresh-closed.png'));
      await sleep(4500);
      state.refresh.reopened = await js(`!document.querySelector('#welcome') && document.querySelectorAll('.case').length`);
      // Close store: the shutter comes down and the app quits on its own.
      const t0 = Date.now();
      app.once('before-quit', () => console.log('STORE closed after', Date.now() - t0, 'ms', JSON.stringify(state.refresh)));
      closeStore();
      await sleep(2200); await capture(SELFTEST.replace(/\.png$/i, '-store-closed.png'));
      return;
    }
    const openKey = process.env.GAME_SHELF_SELFTEST_OPEN;
    if (openKey) {
      await js(`[...document.querySelectorAll('.case')].find((c) => c.dataset.key === ${JSON.stringify(openKey)})?.click()`, true);
      await sleep(6000);
      state.viewer = await js(`({
        open: !!document.querySelector('.viewer.ready'),
        flipped: !!document.querySelector('.v-card.flipped'),
        loaded: !document.querySelector('.face.back.loading'),
        shots: [...document.querySelectorAll('.b-shots img')].filter((i) => i.naturalWidth > 0).length,
        features: document.querySelectorAll('.b-feat li').length,
        specs: document.querySelectorAll('.b-specs dd').length,
      })`);
      await capture(SELFTEST.replace(/\.png$/i, '-open.png'));
      if (DEMO && process.env.GAME_SHELF_SELFTEST_PLAY) {
        // Demo games are fictional, so pressing Play starts nothing: safe to film the disc spinning.
        await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))`, true);
        await sleep(1900);
        state.play = await js(`({ open: !!document.querySelector('.open-case.open'), spinning: !!document.querySelector('.open-case.spin') })`);
        await capture(SELFTEST.replace(/\.png$/i, '-play.png'));
        await sleep(5000);
        state.play.closedAgain = await js(`!document.querySelector('.viewer')`);
      } else {
        await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`, true);
        await sleep(2000);
        state.viewer.closedAgain = await js(`!document.querySelector('.viewer')`);
      }
    }
    if (process.env.GAME_SHELF_SELFTEST_STYLES) { // one screenshot per "Show games as" style, plus a hover in each
      const before = readConfig().caseStyle;
      for (const [id] of CASE_STYLES) {
        editConfig((c) => { c.caseStyle = id; });
        refreshPage();
        await sleep(1800);
        await capture(SELFTEST.replace(/\.png$/i, `-style-${id}.png`));
        const r = await js(`(() => { const c = document.querySelectorAll('.case')[6]; if (!c) return null; const b = c.getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; })()`);
        if (r) {
          win.webContents.sendInputEvent({ type: 'mouseMove', x: r.x, y: r.y });
          await sleep(900);
          await capture(SELFTEST.replace(/\.png$/i, `-style-${id}-hover.png`));
          win.webContents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
        }
      }
      editConfig((c) => { if (before) c.caseStyle = before; else delete c.caseStyle; });
      refreshPage();
      await sleep(1200);
    }
    if (process.env.GAME_SHELF_SELFTEST_SHOP) { // set the shop sign name and read it back from the page
      const before = readConfig().shopName;
      await js(`window.shelfAPI.setShopName(${JSON.stringify(process.env.GAME_SHELF_SELFTEST_SHOP)})`);
      await sleep(1500);
      state.shop = { saved: readConfig().shopName, shown: await js(`[...document.querySelectorAll('.shop-name')].map((e) => e.textContent)`) };
      await js(`window.gameShelfShopName()`); await sleep(500);
      await capture(SELFTEST.replace(/\.png$/i, '-shopname.png'));
      await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      editConfig((c) => { if (before) c.shopName = before; else delete c.shopName; });
    }
    if (process.env.GAME_SHELF_SELFTEST_LATER) { // "<name>|<name>…": add them plus two shelf games to Play Later, then open it
      editConfig((c) => { c.playLater = []; });
      for (const g of library.games.slice(2, 4)) addLater({ key: g.key });
      for (const n of process.env.GAME_SHELF_SELFTEST_LATER.split('|')) addLater({ name: n });
      await js(`window.gameShelfLater.open()`, true);
      for (let i = 0; i < 40 && laterList().some((x) => !x.key && !x.cover && !x.noCover); i++) await sleep(500);
      await js(`window.gameShelfLater.refresh()`);
      await sleep(1500);
      state.later = { saved: laterView().map((x) => ({ name: x.name, owned: x.owned, cover: x.cover || null, noCover: !!x.noCover })),
        shown: await js(`[...document.querySelectorAll('.pl-item')].map((x) => ({ name: x.querySelector('b').textContent, img: !!x.querySelector('img') && x.querySelector('img').naturalWidth > 0, play: !!x.querySelector('.pl-play') }))`),
        count: await js(`document.querySelector('.later-count').textContent`) };
      await capture(SELFTEST.replace(/.png$/i, '-later.png'));
      await js(`window.gameShelfLater.close()`);
    }
    if (process.env.GAME_SHELF_SELFTEST_COVERS) { // "<key to find again>|<key to pick>|<wiki title>"
      const [againKey, pickKey, title] = process.env.GAME_SHELF_SELFTEST_COVERS.split('|');
      await findCoverAgain(againKey);
      const a = library.games.find((g) => g.key === againKey);
      const picked = await js(`window.shelfAPI.coverPick(${JSON.stringify(pickKey)}, { source: 'wiki', id: ${JSON.stringify(title)} })`);
      const p = library.games.find((g) => g.key === pickKey);
      state.covers = { foundAgain: !!(a && a.cover), againCover: a && a.cover, picked, pickedCover: p && p.cover, pickSaved: (readConfig().wikipedia || {})[pickKey] };
    }
    if (process.env.GAME_SHELF_SELFTEST_PICKER) { // open the cover picker and search
      win.webContents.send('cover-picker', library.games[0].key);
      await sleep(1000);
      await js(`(() => { const i = document.querySelector('.cp-form input'); i.value = ${JSON.stringify(process.env.GAME_SHELF_SELFTEST_PICKER)}; i.form.requestSubmit(); })()`, true);
      await sleep(15000);
      state.picker = await js(`({ results: document.querySelectorAll('.cp-item img').length, loaded: [...document.querySelectorAll('.cp-item img')].filter((i) => i.naturalWidth > 0).length, status: document.querySelector('.cp-status')?.textContent })`);
      await capture(SELFTEST.replace(/\.png$/i, '-picker.png'));
      await js(`window.gameShelfPicker.close()`);
    }
    if (process.env.GAME_SHELF_SELFTEST_GUIDE) { // walk through the setup guide, one screenshot per step
      await js(`window.gameShelfGuide.start()`, true);
      state.guide = [];
      for (let i = 0; i < 20; i++) {
        await sleep(i === 0 ? 900 : 1300);
        const id = await js(`window.gameShelfGuide.step`);
        if (!id) break;
        state.guide.push(id);
        await capture(SELFTEST.replace(/\.png$/i, `-guide-${String(i + 1).padStart(2, '0')}-${id}.png`));
        await js(`window.gameShelfGuide.next()`, true);
        if (id === 'sources') await sleep(2500); // scanning
      }
      state.guideClosed = await js(`!window.gameShelfGuide.open`);
    }
    console.log('SELFTEST ' + JSON.stringify({ ...state, demo: DEMO, pinning: !!SetWindowPos, bounds: win.getBounds(), errors }, null, 2));
    quit();
  });
}

// GAME_SHELF_SCREENSHOTS=<folder> (use with --demo): welcome, shelf, hover and back-cover images.
function screenshotTour() {
  win.webContents.once('did-finish-load', async () => {
    fs.mkdirSync(SCREENSHOTS, { recursive: true });
    const W = 1600;
    await sleep(1900); await capture(path.join(SCREENSHOTS, 'welcome.png'), W);
    await sleep(4000); await js(`document.querySelector('.toast')?.classList.remove('on')`);
    await sleep(400); await capture(path.join(SCREENSHOTS, 'shelf.png'), W);
    const pts = await hoverCases(3);
    await sleep(700); await capture(path.join(SCREENSHOTS, 'hover.png'), W);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
    await sleep(500);
    await js(`document.querySelectorAll('.case')[${Math.min(2, pts.length - 1)}].click()`, true);
    await sleep(2600); await capture(path.join(SCREENSHOTS, 'back-cover.png'), W);
    await js(`document.querySelector('.v-card').click()`, true);
    await sleep(1400); await capture(path.join(SCREENSHOTS, 'front-cover.png'), W);

    // Play: the case opens and the disc spins, with the launch status underneath.
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))`, true);
    await sleep(2000); await capture(path.join(SCREENSHOTS, 'play.png'), W);
    await sleep(5500);

    // Favourites shelf + shelves arranged by genre.
    const keys = library.games.map((g) => g.key);
    editConfig((c) => { c.favourites = [keys[4], keys[9], keys[13]].filter(Boolean); c.arrange = 'genre'; });
    refreshPage();
    await sleep(3000); await js(`document.querySelector('.toast')?.classList.remove('on')`);
    await sleep(400); await capture(path.join(SCREENSHOTS, 'genre-favourites.png'), W);

    // The other themes.
    for (const id of ['walnut', 'oak', 'midnight', 'neon', 'glass', 'arcade', 'gameboy', 'vhs']) {
      await js(`document.documentElement.dataset.theme = ${JSON.stringify(id)}`);
      await sleep(500); await capture(path.join(SCREENSHOTS, `theme-${id}.png`), W);
    }

    // "Show games as": spines and cartridges.
    editConfig((c) => { c.arrange = 'platform'; c.favourites = []; });
    await js(`document.documentElement.dataset.theme = 'store'`);
    for (const id of ['stand', 'spines', 'carts']) {
      editConfig((c) => { c.caseStyle = id; });
      refreshPage();
      await sleep(2000); await capture(path.join(SCREENSHOTS, `style-${id}.png`), W);
    }
    editConfig((c) => { c.caseStyle = 'covers'; });

    // Play Later: two games from the shelf plus three more (fictional, so the covers are drawn).
    refreshPage();
    await sleep(1500);
    editConfig((c) => { c.playLater = []; });
    for (const g of library.games.slice(2, 4)) addLater({ key: g.key });
    for (const n of ['Hollow Tide II', 'Starfall Drifters: Afterglow', 'Ember Saga']) addLater({ name: n });
    await js(`window.gameShelfLater.open()`, true);
    await sleep(1500); await capture(path.join(SCREENSHOTS, 'play-later.png'), W);
    await js(`window.gameShelfLater.close()`);
    editConfig((c) => { c.playLater = []; });

    // The setup guide: choosing where games come from, then one of the arrow-pointing tour steps.
    editConfig((c) => { c.arrange = 'platform'; c.favourites = []; });
    await js(`document.documentElement.dataset.theme = 'store'`);
    refreshPage();
    await sleep(2000);
    await js(`window.gameShelfGuide.start()`, true);
    await sleep(1200); await js(`window.gameShelfGuide.next()`, true);
    await sleep(1200); await capture(path.join(SCREENSHOTS, 'setup-guide.png'), W);
    await js(`window.gameShelfGuide.next()`, true); // apply sources
    await sleep(2500); await js(`window.gameShelfGuide.next()`, true);
    await sleep(1500); await capture(path.join(SCREENSHOTS, 'setup-guide-tour.png'), W);
    console.log(`SCREENSHOTS saved to ${SCREENSHOTS}`);
    quit();
  });
}

// ---------- IPC ----------
// The library plus the viewer's own choices: favourites, play counts and shelf arrangement.
function withPrefs(lib) {
  const c = readConfig();
  return { ...lib, onboarded: !!c.onboarded, favourites: c.favourites || [], plays: c.plays || {}, arrange: c.arrange || 'platform',
    genreOverride: c.genre || {}, theme: c.theme || 'store', shopName: c.shopName || '', hoverSound: c.hoverSound || 'shelf', caseStyle: c.caseStyle || 'covers' };
}
ipcMain.handle('get-library', async () => withPrefs(initialScanDone ? library : await rescan()));

const ARRANGE = [['platform', 'Platform'], ['genre', 'Genre'], ['az', 'A–Z'], ['played', 'Most played']];
const HOVER_SOUNDS = [['shelf', 'Shelf clack'], ['shelf-quiet', 'Shelf clack (start-up volume)'], ['tick', 'Console tick'],
  ['focus', 'Dashboard focus'], ['haptic', 'Haptic thump'], ['glass', 'Glass ping'], ['swish', 'Cinematic swish'],
  ['asmr', 'Soft tap'], ['off', 'None']];
function setHoverSound(id) {
  editConfig((c) => { c.hoverSound = id; });
  if (alive()) win.webContents.send('hover-sound', id); // switch and play it once, as a preview
}
const hoverItems = () => {
  const cur = readConfig().hoverSound || 'shelf';
  return HOVER_SOUNDS.map(([id, label]) => ({ label, type: 'radio', checked: cur === id, click: () => setHoverSound(id) }));
};
ipcMain.on('hover-menu', () => Menu.buildFromTemplate(hoverItems()).popup({ window: win }));
const CASE_STYLES = [['covers', 'Covers facing out'], ['stand', 'Tiered display stand'], ['spines', 'Spines (cases side by side)'], ['carts', 'Cartridges']];
function setCaseStyle(id) { editConfig((c) => { c.caseStyle = id; }); refreshPage(); }
const caseStyleItems = () => {
  const cur = readConfig().caseStyle || 'covers';
  return CASE_STYLES.map(([id, label]) => ({ label, type: 'radio', checked: cur === id, click: () => setCaseStyle(id) }));
};
const THEMES = [['store', '90s Game Store'], ['walnut', 'Walnut'], ['oak', 'Oak'], ['midnight', 'Midnight'], ['neon', 'Neon'], ['glass', 'Glass'],
  ['arcade', 'Arcade (retro)'], ['gameboy', 'Game Boy (retro)'], ['vhs', 'VHS (retro)']];
function setTheme(id) { editConfig((c) => { c.theme = id; }); refreshPage(); }
const themeItems = () => {
  const cur = readConfig().theme || 'store';
  return THEMES.map(([id, label]) => ({ label, type: 'radio', checked: cur === id, click: () => setTheme(id) }));
};
ipcMain.on('theme-menu', () => Menu.buildFromTemplate([
  { label: 'Show games as', enabled: false }, ...caseStyleItems(), { type: 'separator' },
  { label: 'Theme', enabled: false }, ...themeItems(), { type: 'separator' },
  { label: 'Shop sign name…', click: () => { if (alive()) win.webContents.send('shop-name-edit'); } },
]).popup({ window: win }));
// The 90s Game Store's sign: your own shop name (empty = the default).
ipcMain.handle('set-shop-name', (_e, name) => {
  const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  editConfig((c) => { if (n) c.shopName = n; else delete c.shopName; });
  refreshPage();
  return n;
});
const refreshPage = () => { if (win && !win.isDestroyed()) win.webContents.send('library-changed'); };
function toggleFavourite(key) {
  editConfig((c) => {
    const f = new Set(c.favourites || []);
    if (f.has(key)) f.delete(key); else f.add(key);
    c.favourites = [...f];
  });
  refreshPage();
}
function setArrange(mode) { editConfig((c) => { c.arrange = mode; }); refreshPage(); }
const arrangeItems = () => {
  const cur = readConfig().arrange || 'platform';
  return ARRANGE.map(([id, label]) => ({ label, type: 'radio', checked: cur === id, click: () => setArrange(id) }));
};
ipcMain.on('toggle-favourite', (_e, key) => toggleFavourite(key));
ipcMain.on('arrange-menu', () => Menu.buildFromTemplate(arrangeItems()).popup({ window: win }));
ipcMain.handle('get-info', () => ({ demo: DEMO, noGuide: !!(SELFTEST || SCREENSHOTS) }));

// ---------- setup guide (first run, or right-click → Setup guide) ----------
function displayChoices() {
  const primary = screen.getPrimaryDisplay();
  const cur = targetDisplay().id;
  return [...screen.getAllDisplays()].sort((a, b) => a.bounds.x - b.bounds.x).map((d, i) => ({
    id: d.id === primary.id ? 'primary' : d.id,
    label: `Screen ${i + 1}${d.id === primary.id ? ' (main)' : ''}`,
    size: `${d.size.width}×${d.size.height}`,
    current: d.id === cur,
  }));
}
ipcMain.handle('setup-get', () => {
  const c = readConfig();
  return {
    folders: (c.shortcutFolders || []).map(expandFolder),
    scanDesktop: c.scanDesktop !== false,
    scanLaunchers: c.scanLaunchers !== false,
    displays: displayChoices(),
    autostart: DEMO ? null : startsWithWindows(),
    desktopGames: path.join(app.getPath('desktop'), 'Games'),
    games: library.games.length,
    demo: DEMO,
  };
});
ipcMain.handle('setup-choose-folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose the folder with your game shortcuts', properties: ['openDirectory', 'createDirectory'] });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});
ipcMain.handle('setup-make-games-folder', () => {
  const p = path.join(app.getPath('desktop'), 'Games');
  fs.mkdirSync(p, { recursive: true });
  return p;
});
ipcMain.handle('setup-apply', async (_e, s) => {
  editConfig((c) => {
    c.shortcutFolders = [...new Set((s.folders || []).filter(Boolean))];
    c.scanDesktop = !!s.scanDesktop;
    c.scanLaunchers = !!s.scanLaunchers;
  });
  if (!DEMO) watchFolders();
  if (scanning) await scanning; // a scan with the old settings may be running
  const lib = await rescan();
  return { games: lib.games.length };
});
ipcMain.handle('setup-display', (_e, id) => {
  editConfig((c) => { c.display = id; });
  fitToScreen();
  updateTray();
  return displayChoices();
});
ipcMain.handle('setup-autostart', (_e, on) => {
  if (DEMO) return null;
  setStartsWithWindows(!!on);
  return startsWithWindows();
});
ipcMain.handle('setup-open-folder', (_e, p) => shell.openPath(p));
ipcMain.on('setup-start', () => { guiding = true; peek(); });
ipcMain.on('setup-done', () => {
  guiding = false;
  editConfig((c) => { c.onboarded = true; });
  endPeek();
});
const showGuide = () => { if (!alive()) return; if (!win.isVisible()) showShelf(); win.webContents.send('show-guide'); };

// ---------- launch status: watch which window comes to the front after Play ----------
// Launchers that show up first while a game gets ready, by process name.
const LAUNCHER_EXES = {
  'steam.exe': 'Steam', 'steamwebhelper.exe': 'Steam', 'epicgameslauncher.exe': 'Epic Games',
  'upc.exe': 'Ubisoft Connect', 'ubisoftconnect.exe': 'Ubisoft Connect', 'ubisoftgamelauncher.exe': 'Ubisoft Connect',
  'eadesktop.exe': 'the EA app', 'battle.net.exe': 'Battle.net', 'launcher.exe': 'the Rockstar launcher',
  'rockstarservice.exe': 'the Rockstar launcher', 'playgtav.exe': 'the Rockstar launcher',
  'xboxpcapp.exe': 'the Xbox app', 'gamelaunchhelper.exe': 'the Xbox app', 'gogalaxy.exe': 'GOG Galaxy',
};
// Windows bits that can take focus without meaning anything.
const IGNORE_EXES = new Set(['explorer.exe', 'searchhost.exe', 'searchapp.exe', 'shellexperiencehost.exe',
  'startmenuexperiencehost.exe', 'textinputhost.exe', 'lockapp.exe', 'applicationframehost.exe', 'consent.exe', 'dwm.exe']);
const exeNames = new Map();
function exeOf(pid) {
  if (exeNames.has(pid)) return Promise.resolve(exeNames.get(pid));
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true }, (err, out) => {
      const name = (!err && (out.match(/^"([^"]+)"/m) || [])[1] || '').toLowerCase();
      if (name) exeNames.set(pid, name);
      resolve(name);
    });
  });
}
function foregroundPid() {
  if (!GetForegroundWindow) return 0;
  try { const out = [0]; GetWindowThreadProcessId(GetForegroundWindow(), out); return out[0] || 0; } catch { return 0; }
}
const VIA = { 'Steam': ' through Steam', 'Epic Games': ' through Epic Games', 'Ubisoft Connect': ' through Ubisoft Connect', 'Xbox': ' through Xbox' };
let watchId = 0;
function sendStatus(key, stage, text) { if (alive()) win.webContents.send('launch-status', { key, stage, text }); }
async function watchLaunch(g, startPid) {
  const id = ++watchId;
  const t0 = Date.now();
  let last = '';
  let slowSaid = false;
  sendStatus(g.key, 'waiting', `Waiting for ${g.name} to open…`);
  while (id === watchId && Date.now() - t0 < 90000) {
    await sleep(400);
    const pid = foregroundPid();
    if (pid && pid !== process.pid && pid !== startPid) {
      const exe = await exeOf(pid);
      if (exe && !IGNORE_EXES.has(exe) && !exe.startsWith('electron')) {
        if (LAUNCHER_EXES[exe]) {
          const text = `${LAUNCHER_EXES[exe]} is getting ${g.name} ready…`;
          if (text !== last) { sendStatus(g.key, 'launcher', text); last = text; }
          continue;
        }
        sendStatus(g.key, 'running', `${g.name} is running. Have fun!`);
        return;
      }
    }
    if (!slowSaid && Date.now() - t0 > 15000) {
      slowSaid = true;
      sendStatus(g.key, 'slow', `Still starting ${g.name}… big games can take a minute.`);
    }
  }
  if (id === watchId) sendStatus(g.key, 'timeout', `${g.name} hasn't shown a window yet. It may still be loading.`);
}

ipcMain.handle('launch', async (_e, key) => {
  const g = library.games.find((x) => x.key === key);
  if (!g) throw new Error('That game is no longer installed');
  editConfig((c) => { c.plays = { ...(c.plays || {}), [key]: ((c.plays || {})[key] || 0) + 1 }; });
  if (DEMO) { // demo games are fictional: nothing to start
    sendStatus(key, 'running', `${g.name} is a demo game, so nothing starts. In your own library it would be loading now.`);
    endPeek();
    return;
  }
  const startPid = foregroundPid();
  sendStatus(key, 'starting', `Starting ${g.name}${VIA[g.platform] || ''}…`);
  if (g.file) {
    const err = await shell.openPath(g.file);
    if (err) throw new Error(err);
  } else if (g.uri && g.uri.startsWith('shell:AppsFolder\\')) {
    // Xbox / Game Pass apps start through Explorer's app folder.
    spawn('explorer.exe', [g.uri], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else if (g.uri && /^(steam|uplay|com\.epicgames\.launcher):\/\//.test(g.uri)) {
    await shell.openExternal(g.uri);
  } else {
    throw new Error('No way to launch this game');
  }
  endPeek();
  watchLaunch(g, startPid);
});

ipcMain.on('hide-shelf', hideShelf);

// Back-cover details: one request per game at a time, cached on disk by lib/details.
const detailJobs = new Map();

// ---------- covers: look again, or let the player pick the right game ----------
// Forget a game's cover and back-cover match, so the next scan looks both up from scratch.
function forgetCover(key) {
  resetCover(COVERS, key);
  const idsPath = path.join(COVERS, 'details', 'ids.json');
  try {
    const ids = JSON.parse(fs.readFileSync(idsPath, 'utf8'));
    if (key in ids) { delete ids[key]; fs.writeFileSync(idsPath, JSON.stringify(ids, null, 2)); }
  } catch { /* no details yet */ }
  detailJobs.delete(key);
}
async function coverNow(key) {
  if (scanning) await scanning;
  const lib = await rescan();
  return lib.games.find((g) => g.key === key) || null;
}
async function findCoverAgain(key) {
  const g = library.games.find((x) => x.key === key);
  if (!g || !alive()) return;
  win.webContents.send('cover-status', { key, text: `Looking for a cover for ${g.name}…` });
  forgetCover(key);
  const after = await coverNow(key);
  win.webContents.send('cover-status', { key, done: true, text: after && after.cover
    ? `Found a cover for ${g.name}. Not the right one? Right-click it → Choose the right game…`
    : `No cover found for ${g.name}. Try right-click → Choose the right game…` });
}
// Small preview images for the picker (the page can't load remote images directly).
async function previewOf(urls) {
  for (const url of urls || []) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'GameShelf/1.0 (https://github.com/RahulChandra99/game-shelf)' } });
      if (!r.ok) continue;
      const img = nativeImage.createFromBuffer(Buffer.from(await r.arrayBuffer()));
      if (img.isEmpty()) continue;
      return img.resize({ width: 200, quality: 'good' }).toJPEG(82).toString('base64');
    } catch { /* try the next one */ }
  }
  return null;
}
ipcMain.handle('cover-search', async (_e, term) => {
  const q = String(term || '').trim();
  if (!q) return [];
  const [steam, wiki] = await Promise.all([
    steamCandidates(q).catch(() => []),
    wikiCandidates(q).catch(() => []),
  ]);
  const all = [...steam, ...wiki];
  const previews = await Promise.all(all.map((c) => previewOf(c.urls)));
  return all.map((c, i) => (previews[i] ? { source: c.source, id: c.id, name: c.name, note: c.note || '', img: `data:image/jpeg;base64,${previews[i]}` } : null)).filter(Boolean);
});
ipcMain.handle('cover-pick', async (_e, { key, source, id }) => {
  editConfig((c) => {
    c.steamIds = { ...(c.steamIds || {}) };
    c.wikipedia = { ...(c.wikipedia || {}) };
    if (source === 'steam') {
      c.steamIds[key] = Number(id);
      delete c.wikipedia[key];
      c.skipSteam = (c.skipSteam || []).filter((k) => k !== key);
    } else {
      c.wikipedia[key] = String(id);
      delete c.steamIds[key];
    }
    c.noCover = (c.noCover || []).filter((k) => k !== key);
  });
  forgetCover(key);
  const after = await coverNow(key);
  return { ok: !!(after && after.cover) };
});
// ---------- Play Later: games to play next, or ones you don't own yet ----------
// Kept in the settings as playLater: [{ id, name, key?, cover?, added }]. A game on the shelf is
// linked by key and shows its shelf cover; anything else gets a cover looked up by name.
const LATER_DIR = 'later';
const laterList = () => (Array.isArray(readConfig().playLater) ? readConfig().playLater : []);
const sendLater = () => { if (alive()) win.webContents.send('later-changed'); };
const nameKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
function laterView() {
  const games = library.games || [];
  return laterList().map((it) => {
    const g = (it.key && games.find((x) => x.key === it.key)) || games.find((x) => nameKey(x.name) === nameKey(it.name));
    if (g) return { ...it, key: g.key, name: g.name, owned: true, cover: g.cover || null, coverV: g.coverV, platform: g.platform };
    // the demo never goes online: its made-up games keep their drawn covers
    return { ...it, owned: false, coverV: it.coverV, drawn: DEMO && !process.env.GAME_SHELF_SELFTEST_LATER };
  });
}
const laterJobs = new Set();
async function laterCover(id) {
  if ((DEMO && !process.env.GAME_SHELF_SELFTEST_LATER) || laterJobs.has(id)) return;
  const it = laterList().find((x) => x.id === id);
  if (!it || it.cover || it.key) return;
  laterJobs.add(id);
  try {
    const dir = path.join(COVERS, LATER_DIR);
    fs.mkdirSync(dir, { recursive: true });
    const base = `${slug(it.name)}-${id.slice(-4)}`;
    let file = null;
    const sid = await steamSearch(it.name).catch(() => null);
    if (sid && await steamDownload(sid, path.join(dir, base + '.jpg')).catch(() => false)) file = base + '.jpg';
    if (!file) file = await wikiCover(it.name, path.join(dir, base)).catch(() => null);
    editConfig((c) => {
      const x = (c.playLater || []).find((y) => y.id === id);
      if (!x) return;
      if (file) { x.cover = `${LATER_DIR}/${file}`; x.coverV = Date.now(); } else x.noCover = true;
    });
  } finally { laterJobs.delete(id); }
  sendLater();
}
function addLater({ name, key }) {
  const g = key && (library.games || []).find((x) => x.key === key);
  const n = String((g && g.name) || name || '').trim().slice(0, 120);
  if (!n) return null;
  const dup = laterView().find((x) => (key && x.key === key) || nameKey(x.name) === nameKey(n));
  if (dup) return dup.id;
  const id = `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  editConfig((c) => { c.playLater = [...(Array.isArray(c.playLater) ? c.playLater : []), { id, name: n, ...(g ? { key } : {}), added: new Date().toISOString().slice(0, 10) }]; });
  sendLater();
  laterCover(id);
  return id;
}
function removeLater(id) {
  let gone = null;
  editConfig((c) => { gone = (c.playLater || []).find((x) => x.id === id); c.playLater = (c.playLater || []).filter((x) => x.id !== id); });
  if (gone && gone.cover && gone.cover.startsWith(LATER_DIR + '/')) fs.rm(path.join(COVERS, gone.cover), { force: true }, () => {});
  sendLater();
}
ipcMain.handle('later-get', () => {
  const v = laterView();
  for (const it of v) if (!it.owned && !it.cover && !it.noCover) laterCover(it.id); // covers still missing (e.g. added offline)
  return v;
});
ipcMain.handle('later-add', (_e, item) => addLater(item || {}));
ipcMain.handle('later-remove', (_e, id) => removeLater(id));
ipcMain.handle('later-move', (_e, { id, dir }) => {
  editConfig((c) => {
    const l = Array.isArray(c.playLater) ? c.playLater : [];
    const i = l.findIndex((x) => x.id === id), j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]];
  });
  sendLater();
});
ipcMain.handle('later-retry-cover', (_e, id) => {
  editConfig((c) => { const x = (c.playLater || []).find((y) => y.id === id); if (x) { delete x.noCover; delete x.cover; } });
  return laterCover(id);
});

function detailsFor(key) {
  const g = library.games.find((x) => x.key === key);
  if (!g) return Promise.resolve(null);
  if (DEMO) return Promise.resolve(demo.details(key));
  if (!detailJobs.has(key)) {
    detailJobs.set(key, getDetails({ game: g, cfg: readConfig(), coversDir: COVERS })
      .catch((e) => { console.warn(`Details for ${g.name} failed: ${e.message}`); return null; })
      .finally(() => setTimeout(() => detailJobs.delete(key), 0)));
  }
  return detailJobs.get(key);
}
ipcMain.handle('get-details', (_e, key) => detailsFor(key));

// Fetch every game's details quietly in the background, so cases open instantly.
async function prefetchDetails() {
  for (const g of [...library.games]) {
    await detailsFor(g.key);
    await sleep(400); // stay well under Steam's rate limit
  }
}

ipcMain.on('game-menu', (_e, key) => {
  const g = library.games.find((x) => x.key === key);
  if (!g) return;
  Menu.buildFromTemplate([
    { label: `Play ${g.name}`, click: () => win.webContents.send('play', key) },
    {
      label: (readConfig().favourites || []).includes(key) ? 'Remove from Favourites' : 'Add to Favourites ♥',
      click: () => toggleFavourite(key),
    },
    (() => {
      const it = laterView().find((x) => x.key === key);
      return it
        ? { label: 'Remove from Play Later', click: () => removeLater(it.id) }
        : { label: 'Add to Play Later', click: () => { addLater({ key }); if (alive()) win.webContents.send('later-toast', `${g.name} added to Play Later`); } };
    })(),
    {
      label: 'Genre',
      submenu: (() => {
        const cur = (readConfig().genre || {})[key];
        const set = (v) => { editConfig((c) => { c.genre = { ...(c.genre || {}) }; if (v) c.genre[key] = v; else delete c.genre[key]; }); refreshPage(); };
        return [
          { label: 'Automatic', type: 'radio', checked: !cur, click: () => set(null) },
          { type: 'separator' },
          ...GENRE_NAMES.filter((n) => n !== 'Other').map((n) => ({ label: n, type: 'radio', checked: cur === n, click: () => set(n) })),
        ];
      })(),
    },
    {
      label: 'Open file location',
      enabled: !DEMO && !!(g.file || g.installDir),
      click: () => (g.file ? shell.showItemInFolder(g.file) : shell.openPath(g.installDir)),
    },
    { type: 'separator' },
    { label: 'Find cover again', enabled: !DEMO, click: () => findCoverAgain(key) },
    { label: 'Choose the right game…', enabled: !DEMO, click: () => { if (alive()) win.webContents.send('cover-picker', key); } },
    {
      label: 'Use my own image…',
      enabled: !DEMO,
      click: async () => {
        const r = await dialog.showOpenDialog(win, {
          title: `Choose a cover for ${g.name}`,
          filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
          properties: ['openFile'],
        });
        if (r.canceled || !r.filePaths[0]) return;
        setCustomCover(COVERS, key, r.filePaths[0]);
        rescan();
      },
    },
    { type: 'separator' },
    {
      label: 'Hide from shelf',
      enabled: !DEMO,
      click: () => {
        editConfig((c) => { c.exclude = [...new Set([...(c.exclude || []), key])]; });
        rescan();
      },
    },
  ]).popup({ window: win });
});

// Refresh and close play out on the shelf: the shutter comes down, then goes back up (or stays down).
function refreshStore() {
  if (!alive() || !win.isVisible()) { rescan(); return; }
  peek();
  win.webContents.send('store-refresh');
}
function closeStore() {
  if (!alive() || !win.isVisible()) { quit(); return; }
  win.webContents.send('store-close');
  setTimeout(quit, 5000); // in case the page never answers
}
ipcMain.handle('refresh-library', async () => withPrefs(await rescan()));
ipcMain.on('quit-app', () => quit());

ipcMain.on('shelf-menu', () => {
  const shop = (readConfig().theme || 'store') === 'store';
  Menu.buildFromTemplate([
    { label: 'Refresh games', click: () => refreshStore() },
    { label: 'Hide shelf (show desktop files)', click: hideShelf },
    { label: 'Arrange shelves by', submenu: arrangeItems() },
    { label: 'Show games as', submenu: caseStyleItems() },
    { label: 'Theme', submenu: themeItems() },
    { label: 'Hover sound', submenu: hoverItems() },
    ...settingsItems().filter((i) => i.click !== quit),
    { label: shop ? 'Close store' : 'Close Game Shelf', click: () => closeStore() },
  ]).popup({ window: win });
});

// ---------- app lifecycle ----------
app.on('second-instance', () => (win?.isVisible() ? peek() : showShelf()));

app.whenReady().then(() => {
  ensureData();

  protocol.handle('shelf-asset', (req) => {
    const u = new URL(req.url);
    const base = u.hostname === 'covers' ? COVERS : null;
    const file = base && path.normalize(path.join(base, decodeURIComponent(u.pathname)));
    if (!file || !file.startsWith(base + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  if (!DEMO) {
    try {
      library = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
      initialScanDone = true;
    } catch { /* first run: wait for the scan */ }
  }
  rescan().then(() => { if (!DEMO && !SELFTEST) setTimeout(prefetchDetails, 5000); });
  createWindow();

  tray = new Tray(trayIcon());
  tray.setToolTip(`Game Shelf${DEMO ? ' (demo)' : ''}: ${HOTKEY.replace('Control', 'Ctrl')} brings it forward`);
  tray.on('click', () => (win.isVisible() ? peek() : showShelf()));
  updateTray();
  globalShortcut.register(HOTKEY, () => {
    if (!win.isVisible()) showShelf();
    else if (peeking) { endPeek(); } else peek();
  });
  for (const ev of ['display-metrics-changed', 'display-added', 'display-removed']) {
    screen.on(ev, () => { fitToScreen(); updateTray(); });
  }
  if (!DEMO) {
    watchFolders();
    // Launcher installs don't touch the desktop, so look for new ones now and then.
    setInterval(() => rescan(), 10 * 60 * 1000);
  }
});

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => { /* stay alive in the tray */ });
