// Finds your games (desktop shortcuts, extra shortcut folders, and Steam / Epic / Ubisoft Connect /
// Xbox installs via lib/scan.ps1), works out each game's platform and shelf, and downloads portrait
// cover art from the Steam store (cached on disk).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { wikiCover } = require('./wiki');

const STEAM_ART = (id, file) =>
  `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${id}/${file}`;
const ART_FILES = ['library_600x900_2x.jpg', 'library_600x900.jpg'];
const JUNK = /soundtrack|dlc|upgrade|bundle|season pass|artbook|demo|pack\b|edition upgrade/i;

// One PowerShell call (lib/scan.ps1): desktop shortcuts + launcher-installed games.
function readSources(scanLaunchers, extraFolders = [], scanDesktop = true) {
  const raw = execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'scan.ps1').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'), '-ScanLaunchers', scanLaunchers ? '1' : '0',
    '-ScanDesktop', scanDesktop ? '1' : '0',
    '-ExtraFolders', extraFolders.join('|'),
  ], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  const o = JSON.parse(raw.trim() || '{}');
  const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
  return { shortcuts: arr(o.shortcuts), launchers: arr(o.launchers) };
}

const LAUNCHER_PLATFORM = { steam: 'Steam', epic: 'Epic Games', ubisoft: 'Ubisoft Connect', xbox: 'Xbox' };
const NOT_A_GAME = /redistributable|steamworks|soundtrack|dedicated server|\bsdk\b|proton|steamvr|linux runtime|benchmark/i;

function launcherUri(l) {
  switch (l.source) {
    case 'steam': return `steam://rungameid/${l.id}`;
    case 'epic': return `com.epicgames.launcher://apps/${l.ns}%3A${l.item}%3A${l.id}?action=launch&silent=true`;
    case 'ubisoft': return `uplay://launch/${l.id}/0`;
    case 'xbox': return `shell:AppsFolder\\${l.id}`;
    default: return null;
  }
}

// IDs and names of games already reachable through desktop shortcuts.
function desktopIndex(shortcuts, cfg) {
  const ids = new Set();
  const names = new Set();
  for (const s of shortcuts) {
    const t = s.target || '';
    let m;
    if ((m = t.match(/^steam:\/\/rungameid\/(\d+)/i))) ids.add(`steam:${m[1]}`);
    if ((m = t.match(/^uplay:\/\/launch\/(\d+)/i))) ids.add(`ubisoft:${m[1]}`);
    if ((m = t.match(/^com\.epicgames\.launcher:\/\/apps\/[^?]*%3A([^?%]+)/i))) ids.add(`epic:${m[1]}`);
    names.add(norm(cleanName(s.base)));
    if ((cfg.rename || {})[s.base]) names.add(norm(cfg.rename[s.base]));
  }
  return { ids, names };
}

// Same game? Exact ID, exact name, or (for Xbox, whose names vary) one name inside the other.
function onDesktop(l, desk) {
  if (desk.ids.has(`${l.source}:${l.id}`)) return true;
  const n = norm(l.name);
  if (desk.names.has(n)) return true;
  if (l.source !== 'xbox') return false;
  for (const d of desk.names) {
    const [a, b] = d.length < n.length ? [d, n] : [n, d];
    if (a.length >= 6 && b.includes(a) && a.length / b.length >= 0.65) return true;
  }
  return false;
}

function detectPlatform(s) {
  const t = (s.target || '').toLowerCase();
  if (t.startsWith('steam://')) return 'Steam';
  if (t.startsWith('uplay://')) return 'Ubisoft Connect';
  if (t.startsWith('com.epicgames.launcher://')) return 'Epic Games';
  if (s.ext === '.lnk' && !t) return 'Xbox';            // Store / Game Pass app shortcut
  if (t.includes('\\xboxgames\\')) return 'Xbox';
  if (/cemu|lichii|yuzu|ryujinx|dolphin|rpcs3|pcsx2|retroarch/.test(t)) return 'Emulated';
  return 'PC';
}

const norm = (s) => s.toLowerCase().replace(/[™®©]/g, '').replace(/\(tm\)/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

function cleanName(base) {
  return base.replace(/\s*-\s*Shortcut$/i, '').replace(/[™®©]/g, '').replace(/\(TM\)/g, '')
    .replace(/\s+/g, ' ').trim();
}

const slug = (s) => norm(s).replace(/ /g, '-').slice(0, 60) || 'game';

async function steamSearch(term) {
  const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=english&cc=US`;
  const r = await fetch(url);
  if (!r.ok) return null;
  const items = ((await r.json()).items || []).filter((i) => !JUNK.test(i.name) || JUNK.test(term));
  const q = norm(term).split(' ');
  let best = null, bestScore = 0;
  for (const it of items) {
    const n = norm(it.name);
    if (n === norm(term)) return it.id;
    const words = new Set(n.split(' '));
    const hit = q.filter((w) => words.has(w)).length / q.length;
    const score = hit - Math.abs(words.size - q.length) * 0.02;
    if (hit >= 0.6 && score > bestScore) { best = it.id; bestScore = score; }
  }
  return best;
}

// Newer games keep their art under hashed paths, which the store browse API reports.
async function artUrls(id) {
  const urls = [];
  try {
    const input = { ids: [{ appid: Number(id) }], context: { language: 'english', country_code: 'US' },
      data_request: { include_assets: true } };
    const r = await fetch('https://api.steampowered.com/IStoreBrowseService/GetItems/v1?input_json='
      + encodeURIComponent(JSON.stringify(input)));
    const a = r.ok && (await r.json()).response?.store_items?.[0]?.assets;
    if (a && a.asset_url_format) {
      for (const k of ['library_capsule_2x', 'library_capsule']) {
        if (a[k]) urls.push('https://shared.cloudflare.steamstatic.com/store_item_assets/'
          + a.asset_url_format.replace('${FILENAME}', a[k]));
      }
    }
  } catch { /* fall back to legacy paths */ }
  for (const f of ART_FILES) urls.push(STEAM_ART(id, f));
  return urls;
}

// Possible matches for the "Choose the right game" picker: [{ source, id, name, url }].
async function steamCandidates(term, max = 8) {
  const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=english&cc=US`;
  const r = await fetch(url);
  if (!r.ok) return [];
  const items = ((await r.json()).items || []).filter((i) => !JUNK.test(i.name) || JUNK.test(term)).slice(0, max);
  // urls: the cover art in order of preference; the first one that downloads is used
  return Promise.all(items.map(async (it) => ({ source: 'steam', id: it.id, name: it.name, urls: await artUrls(it.id).catch(() => []) })));
}

async function download(id, dest) {
  for (const u of await artUrls(id)) {
    const r = await fetch(u);
    if (r.ok) { fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer())); return true; }
  }
  return false;
}

async function scanLibrary({ configPath, coversDir, shortcutFolders = null, fetchCovers = true, log = () => {} }) {
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  fs.mkdirSync(coversDir, { recursive: true });
  const indexPath = path.join(coversDir, 'index.json');
  const index = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8')) : {};
  const exclude = new Set(cfg.exclude || []);
  const seen = new Set();

  const { shortcuts, launchers } = readSources(cfg.scanLaunchers !== false, shortcutFolders || cfg.shortcutFolders || [], cfg.scanDesktop !== false);

  const games = [];
  for (const s of shortcuts) {
    if (exclude.has(s.base) || seen.has(s.base)) continue;
    if (s.missing) { log(`skipped (game file not found): ${s.base}`); continue; }
    seen.add(s.base);
    const name = (cfg.rename || {})[s.base] || cleanName(s.base);
    const platform = detectPlatform(s);
    const shelf = (cfg.shelf || {})[s.base] || platform;
    const steamUrlId = (s.target.match(/^steam:\/\/rungameid\/(\d+)/i) || [])[1];
    games.push({ key: s.base, name, file: s.file, platform, shelf, steamUrlId, cover: null });
  }

  // Games installed through launchers that have no desktop shortcut.
  const desk = desktopIndex(shortcuts, cfg);
  for (const l of launchers) {
    const key = `${l.source}:${l.id}`;
    if (!l.id || !l.name || seen.has(key) || exclude.has(key)) continue;
    if (NOT_A_GAME.test(l.name) || onDesktop(l, desk)) continue;
    seen.add(key);
    const platform = LAUNCHER_PLATFORM[l.source];
    games.push({
      key,
      name: (cfg.rename || {})[key] || cleanName(l.name),
      uri: launcherUri(l),
      installDir: l.dir || null,
      platform,
      shelf: (cfg.shelf || {})[key] || platform,
      steamUrlId: l.source === 'steam' ? String(l.id) : undefined,
      cover: null,
    });
  }

  if (fetchCovers) {
    await Promise.all(games.map(async (g) => {
      const file = `${slug(g.name)}.jpg`;
      const dest = path.join(coversDir, file);
      if (index[g.key] && fs.existsSync(path.join(coversDir, index[g.key]))) { g.cover = index[g.key]; return; }
      if ((cfg.noCover || []).includes(g.key)) return;
      const term = (cfg.searchAs || {})[g.key] || g.name;
      const wikiTitle = (cfg.wikipedia || {})[g.key];
      // 1. Steam (exact IDs, then a name search), unless told to skip it.
      if (!wikiTitle && !(cfg.skipSteam || []).includes(g.key)) {
        try {
          const candidates = [];
          if ((cfg.steamIds || {})[g.key]) candidates.push(cfg.steamIds[g.key]);
          if (g.steamUrlId) candidates.push(g.steamUrlId);
          for (const id of candidates) if (await download(id, dest)) { g.cover = file; break; }
          if (!g.cover) {
            const id = await steamSearch(term);
            if (id && await download(id, dest)) g.cover = file;
          }
        } catch (e) { log(`Steam cover error for ${g.name}: ${e.message}`); }
      }
      // 2. The game's Wikipedia article (console, older and non-Steam games).
      if (!g.cover) {
        try {
          g.cover = await wikiCover(term, path.join(coversDir, `${slug(g.name)}-wiki`), wikiTitle);
        } catch (e) { log(`Wikipedia cover error for ${g.name}: ${e.message}`); }
      }
      log(`${g.cover ? 'cover' : 'no cover (using generated art)'}: ${g.name}`);
      if (g.cover) index[g.key] = g.cover;
    }));
    fs.writeFileSync(indexPath, JSON.stringify(index, null, 2));
  } else {
    for (const g of games) if (index[g.key]) g.cover = index[g.key];
  }

  for (const g of games) {
    if (g.cover) { try { g.coverV = Math.round(fs.statSync(path.join(coversDir, g.cover)).mtimeMs); } catch { g.cover = null; } }
  }

  const order = cfg.shelfOrder || [];
  const rank = (s) => (order.indexOf(s) === -1 ? 99 : order.indexOf(s));
  games.sort((a, b) => rank(a.shelf) - rank(b.shelf) || a.name.localeCompare(b.name));
  return { shelfOrder: order, games };
}

function readIndex(coversDir) {
  const p = path.join(coversDir, 'index.json');
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
}
function writeIndex(coversDir, index) {
  fs.writeFileSync(path.join(coversDir, 'index.json'), JSON.stringify(index, null, 2));
}

// Use an image the user picked as a game's cover.
function setCustomCover(coversDir, key, srcPath) {
  const ext = path.extname(srcPath).toLowerCase() || '.jpg';
  const file = `custom-${slug(key)}-${Date.now()}${ext}`;
  fs.mkdirSync(coversDir, { recursive: true });
  fs.copyFileSync(srcPath, path.join(coversDir, file));
  const index = readIndex(coversDir);
  const old = index[key];
  if (old && old.startsWith('custom-')) fs.rmSync(path.join(coversDir, old), { force: true });
  index[key] = file;
  writeIndex(coversDir, index);
}

// Forget a game's cover so the next scan fetches it again.
function resetCover(coversDir, key) {
  const index = readIndex(coversDir);
  if (index[key]) fs.rmSync(path.join(coversDir, index[key]), { force: true });
  delete index[key];
  writeIndex(coversDir, index);
}

module.exports = { scanLibrary, setCustomCover, resetCover, steamSearch, steamCandidates, download, slug };
