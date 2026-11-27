// Back-cover details for a game, built from its Steam store page and cached on disk:
// blurb, screenshots, features, credits, age rating and minimum PC specs.
const fs = require('fs');
const path = require('path');
const { steamSearch, slug } = require('./library');
const { wikiDetails } = require('./wiki');
const { pickGenre } = require('./genres');

const FEATURE_PRIORITY = [
  'Single-player', 'Online PvP', 'Multi-player', 'Online Co-op', 'Co-op', 'Shared/Split Screen',
  'Full controller support', 'Partial Controller Support', 'HDR available', 'Steam Achievements', 'Steam Cloud',
];

const decode = (s) => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
const strip = (s) => decode(s.replace(/<br\s*\/?>|<\/li>/gi, '\n').replace(/<[^>]+>/g, ''));

async function appdetails(id) {
  const r = await fetch(`https://store.steampowered.com/api/appdetails?appids=${id}&l=english&cc=US`);
  if (!r.ok) throw new Error(`Steam returned ${r.status}`);
  const entry = (await r.json())[String(id)];
  return entry && entry.success ? entry.data : null;
}

function parseSpecs(html) {
  if (!html) return null;
  const keys = { OS: 'os', Processor: 'cpu', Memory: 'ram', Graphics: 'gpu', Storage: 'storage' };
  const out = {};
  for (const line of strip(html).split('\n')) {
    const m = line.match(/^\s*(OS|Processor|Memory|Graphics|Storage)[^:]*:\s*(.+)$/);
    if (m && !out[keys[m[1]]]) out[keys[m[1]]] = m[2].trim();
  }
  return Object.keys(out).length ? out : null;
}

function parseRating(d) {
  const r = d.ratings || {};
  if (r.pegi?.rating) return { board: 'PEGI', value: r.pegi.rating.toUpperCase() };
  if (r.esrb?.rating) return { board: 'ESRB', value: r.esrb.rating.toUpperCase() };
  const age = Number(d.required_age);
  return age > 0 ? { board: 'AGE', value: `${age}+` } : null;
}

function readJson(p, fallback) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } }

async function resolveAppId(game, cfg) {
  const tried = new Set();
  const candidates = [(cfg.steamIds || {})[game.key], game.steamUrlId].filter(Boolean);
  for (const id of candidates) {
    tried.add(String(id));
    const d = await appdetails(id);
    if (d && d.type === 'game' && d.short_description) return { id: Number(id), data: d };
  }
  const found = await steamSearch((cfg.searchAs || {})[game.key] || game.name);
  if (found && !tried.has(String(found))) {
    const d = await appdetails(found);
    if (d) return { id: found, data: d };
  }
  return { id: null, data: null };
}

// Steam player tags for an app, most-voted first ("Survival", "FPS", "Stealth" …).
let tagNames = null;
async function steamTags(id, dir) {
  if (!tagNames) {
    const p = path.join(dir, 'steam-tags.json');
    tagNames = readJson(p, null);
    if (!tagNames) {
      const r = await fetch('https://api.steampowered.com/IStoreService/GetTagList/v1/?language=english');
      const list = r.ok ? (await r.json()).response?.tags || [] : [];
      tagNames = Object.fromEntries(list.map((t) => [t.tagid, t.name]));
      if (list.length) fs.writeFileSync(p, JSON.stringify(tagNames));
    }
  }
  const input = { ids: [{ appid: Number(id) }], context: { language: 'english', country_code: 'US' }, data_request: { include_tag_count: 20 } };
  const r = await fetch('https://api.steampowered.com/IStoreBrowseService/GetItems/v1?input_json=' + encodeURIComponent(JSON.stringify(input)));
  if (!r.ok) return [];
  const tags = (await r.json()).response?.store_items?.[0]?.tags || [];
  return tags.sort((a, b) => b.weight - a.weight).map((t) => tagNames[t.tagid]).filter(Boolean).slice(0, 12);
}

// Back-cover details plus `tags` and a single shelf `genre`, added to older cached entries too.
async function getDetails(opts) {
  const d = await getDetailsRaw(opts);
  if (!d) return d;
  const dir = path.join(opts.coversDir, 'details');
  let changed = false;
  if (d.appid && !d.tags) {
    try { d.tags = await steamTags(d.appid, dir); changed = true; } catch { /* try again next time */ }
  }
  const genre = pickGenre(d.tags, d.genres);
  if (d.genre !== genre) { d.genre = genre; changed = true; }
  if (changed) {
    const file = d.appid ? `${d.appid}.json` : `wiki-${slug(opts.game.name)}.json`;
    try { fs.writeFileSync(path.join(dir, file), JSON.stringify(d, null, 2)); } catch { /* cache only */ }
  }
  return d;
}

async function getDetailsRaw({ game, cfg, coversDir }) {
  const dir = path.join(coversDir, 'details');
  fs.mkdirSync(dir, { recursive: true });
  const idsPath = path.join(dir, 'ids.json');
  const ids = readJson(idsPath, {});

  const term = (cfg.searchAs || {})[game.key] || game.name;
  const wikiTitle = (cfg.wikipedia || {})[game.key];
  const skipSteam = Boolean(wikiTitle) || (cfg.skipSteam || []).includes(game.key);

  // Found earlier: a Steam app ID, or "wiki:<article>". Nothing found is never cached, so new
  // sources get a chance on the next start.
  let id = ids[game.key];
  let data = null;
  if (id == null && !skipSteam) ({ id, data } = await resolveAppId(game, cfg));
  if (id == null || String(id).startsWith('wiki:')) {
    const slugName = `wiki-${slug(game.name)}`;
    const cachePath = path.join(dir, `${slugName}.json`);
    const cached = readJson(cachePath, null);
    if (cached) return cached;
    const title = id ? String(id).slice(5) : wikiTitle;
    const d = await wikiDetails(term, path.join(dir, slugName), `details/${slugName}`, title);
    if (!d) return null;
    ids[game.key] = `wiki:${d.title}`;
    fs.writeFileSync(idsPath, JSON.stringify(ids, null, 2));
    fs.writeFileSync(cachePath, JSON.stringify(d, null, 2));
    return d;
  }
  if (ids[game.key] !== id) { ids[game.key] = id; fs.writeFileSync(idsPath, JSON.stringify(ids, null, 2)); }

  const cachePath = path.join(dir, `${id}.json`);
  const cached = readJson(cachePath, null);
  if (cached) return cached;

  data = data || await appdetails(id);
  if (!data) return null;

  const cats = (data.categories || []).map((c) => c.description);
  const features = [...FEATURE_PRIORITY.filter((f) => cats.includes(f)), ...cats.filter((c) => !FEATURE_PRIORITY.includes(c))]
    .filter((f, i, a) => !(['Multi-player', 'PvP'].includes(f) && a.includes('Online PvP')) && !(f === 'Co-op' && a.includes('Online Co-op')))
    .slice(0, 6);

  // Download a few screenshots so the back cover works offline.
  const shotDir = path.join(dir, String(id));
  fs.mkdirSync(shotDir, { recursive: true });
  const shots = [];
  for (const [i, s] of (data.screenshots || []).slice(0, 4).entries()) {
    try {
      const r = await fetch(s.path_thumbnail);
      if (!r.ok) continue;
      fs.writeFileSync(path.join(shotDir, `ss-${i + 1}.jpg`), Buffer.from(await r.arrayBuffer()));
      shots.push(`details/${id}/ss-${i + 1}.jpg`);
    } catch { /* skip this screenshot */ }
  }

  const year = (data.release_date?.date || '').match(/\d{4}/)?.[0] || '';
  const details = {
    appid: id,
    blurb: decode(data.short_description || '').trim(),
    developer: (data.developers || []).join(', '),
    publisher: (data.publishers || []).join(', '),
    year,
    genres: (data.genres || []).map((g) => g.description).slice(0, 3),
    features,
    rating: parseRating(data),
    specs: parseSpecs(data.pc_requirements?.minimum),
    shots,
  };
  fs.writeFileSync(cachePath, JSON.stringify(details, null, 2));
  return details;
}

module.exports = { getDetails };
