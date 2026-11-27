// Fallback source for games the Steam store doesn't have (console games, older PC games,
// emulated games): the game's Wikipedia article for cover art and screenshots, and Wikidata for
// developer, publisher, year, genres, game modes and age rating. Free and keyless.
const fs = require('fs');
const path = require('path');

const UA = { 'User-Agent': 'GameShelf/1.0 (https://github.com/RahulChandra99/game-shelf)' };
const WP = 'https://en.wikipedia.org/w/api.php?format=json&formatversion=2&';
const WD = 'https://www.wikidata.org/w/api.php?format=json&formatversion=2&';

// Wikimedia asks apps to send requests one at a time; space them out and retry once if throttled.
let queue = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function wfetch(url) {
  const job = queue.then(async () => {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(url, { headers: UA });
      if ((r.status === 429 || r.status >= 500) && attempt < 2) { await sleep(2000 * (attempt + 1)); continue; }
      await sleep(150);
      return r;
    }
  });
  queue = job.catch(() => {});
  return job;
}
async function json(url) {
  const r = await wfetch(url);
  if (!r.ok) throw new Error(`Wikipedia returned ${r.status}`);
  return r.json();
}

const norm = (s) => s.toLowerCase().replace(/[™®©]/g, '').replace(/\(tm\)/g, '')
  .replace(/[^a-z0-9]+/g, ' ').replace(/^the /, '').trim();
const bare = (title) => title.replace(/\s*\([^)]*\)\s*$/, '');

// The Wikipedia article for a game, or null. Prefers an exact title match, and the original game
// over a remake ("Foo" beats "Foo (2026 video game)").
async function findArticle(name) {
  const s = await json(`${WP}action=query&list=search&srlimit=8&srsearch=${encodeURIComponent(`${name} video game`)}`);
  const titles = (s.query?.search || []).map((x) => x.title);
  if (!titles.length) return null;
  const p = await json(`${WP}action=query&redirects=1&prop=description|pageprops&ppprop=wikibase_item&titles=${encodeURIComponent(titles.join('|'))}`);
  const pages = new Map((p.query?.pages || []).map((pg) => [pg.title, pg]));
  const want = norm(name);
  const words = want.split(' ');
  let best = null, bestScore = 0;
  titles.forEach((t, i) => {
    const pg = pages.get(t);
    const desc = (pg?.description || '').toLowerCase();
    if (!pg || !/video game/.test(desc) || /series|franchise|character|list of/.test(desc)) return;
    const n = norm(bare(t));
    const have = new Set(n.split(' '));
    const hit = words.filter((w) => have.has(w)).length / words.length;
    if (hit < 0.6) return;
    let score = hit - Math.abs(have.size - words.length) * 0.03 - i * 0.01;
    if (n === want) score += 1;
    if (t === bare(t)) score += 0.2; else if (/^\(video game\)$/i.test(t.slice(bare(t).length).trim())) score += 0.15;
    if (score > bestScore) { best = { title: t, qid: pg.pageprops?.wikibase_item || null }; bestScore = score; }
  });
  return best;
}

// The infobox image (the cover), plus other images uploaded to English Wikipedia for this
// article, which for games are almost always screenshots. Commons images (photos of people,
// places, logos) are left out.
async function articleImages(title) {
  const w = await json(`${WP}action=query&prop=revisions&rvprop=content&rvslots=main&rvsection=0&titles=${encodeURIComponent(title)}`);
  const text = w.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content || '';
  const m = text.match(/\|\s*image\s*=\s*(?:\[\[)?(?:File:|Image:)?([^|\]\n]+?\.(?:jpe?g|png|gif|webp))/i);
  const coverFile = m ? `File:${m[1].trim()}` : null;

  const im = await json(`${WP}action=query&generator=images&gimlimit=50&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=600&titles=${encodeURIComponent(title)}`);
  const files = (im.query?.pages || []).filter((f) => f.imagerepository === 'local'
    && /image\/(jpeg|png|webp)/.test(f.imageinfo?.[0]?.mime || ''));
  const key = (t) => t.replace(/_/g, ' ').toLowerCase();
  const cover = files.find((f) => coverFile && key(f.title) === key(coverFile))
    || files.find((f) => /cover|box ?art|boxart|packaging/i.test(f.title));
  const shots = files.filter((f) => f !== cover && !/logo|cover|box ?art|icon|wordmark/i.test(f.title))
    .map((f) => f.imageinfo[0].thumburl || f.imageinfo[0].url);
  return { cover: cover ? cover.imageinfo[0].url : null, shots };
}

async function save(url, dest) {
  const r = await wfetch(url);
  if (!r.ok) return false;
  fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
  return true;
}

// Download a game's cover from Wikipedia as `<destBase>.<ext>`. Returns the file name, or null.
async function wikiCover(name, destBase, title = null) {
  const art = title ? { title } : await findArticle(name);
  if (!art) return null;
  const { cover } = await articleImages(art.title);
  if (!cover) return null;
  const ext = (path.extname(new URL(cover).pathname).toLowerCase().replace('.jpeg', '.jpg')) || '.jpg';
  return await save(cover, destBase + ext) ? path.basename(destBase + ext) : null;
}

const ESRB = { 'everyone': 'E', 'everyone 10+': 'E10+', 'teen': 'T', 'mature': 'M', 'mature 17+': 'M', 'adults only': 'AO', 'kids to adults': 'K-A' };

// Back-cover details in the same shape lib/details.js produces from Steam.
async function wikiDetails(name, outDir, assetPrefix, title = null) {
  const art = title ? (await findArticle(title)) || { title, qid: null } : await findArticle(name);
  if (!art) return null;

  const ex = await json(`${WP}action=query&redirects=1&prop=extracts|pageprops&ppprop=wikibase_item&exintro=1&explaintext=1&exsentences=3&titles=${encodeURIComponent(art.title)}`);
  const page = ex.query?.pages?.[0] || {};
  const blurb = (page.extract || '').replace(/\s*\([^()]*\)/g, '').replace(/\s+/g, ' ').trim();
  const qid = art.qid || page.pageprops?.wikibase_item;

  const out = { appid: null, source: 'wikipedia', title: art.title, blurb, developer: '', publisher: '', year: '',
    genres: [], features: [], rating: null, specs: null, shots: [] };

  if (qid) {
    const e = await json(`${WD}action=wbgetentities&props=claims&ids=${qid}`);
    const claims = e.entities?.[qid]?.claims || {};
    const ids = (p) => (claims[p] || []).map((c) => c.mainsnak?.datavalue?.value?.id).filter(Boolean);
    const want = { dev: ids('P178'), pub: ids('P123'), genre: ids('P136').slice(0, 3), mode: ids('P404'),
      pegi: ids('P908').slice(0, 1), esrb: ids('P852').slice(0, 1) };
    const all = [...new Set(Object.values(want).flat())].slice(0, 50);
    let labels = {};
    if (all.length) {
      const l = await json(`${WD}action=wbgetentities&props=labels&languages=en&ids=${all.join('|')}`);
      labels = Object.fromEntries(Object.entries(l.entities || {}).map(([k, v]) => [k, v.labels?.en?.value || '']));
    }
    const names = (list) => list.map((q) => labels[q]).filter(Boolean);
    const cap = (s) => { s = s.replace(/ (video )?game$/i, '').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
    out.developer = names(want.dev).slice(0, 2).join(', ');
    out.publisher = names(want.pub).slice(0, 2).join(', ');
    out.genres = names(want.genre).map(cap);
    out.features = names(want.mode).map(cap).slice(0, 6);
    const years = (claims.P577 || []).map((c) => c.mainsnak?.datavalue?.value?.time?.match(/\d{4}/)?.[0]).filter(Boolean).sort();
    out.year = years[0] || '';
    const pegi = names(want.pegi)[0]?.match(/\d+/)?.[0];
    const esrb = ESRB[(names(want.esrb)[0] || '').toLowerCase()];
    if (pegi) out.rating = { board: 'PEGI', value: pegi };
    else if (esrb) out.rating = { board: 'ESRB', value: esrb };
  }

  // A few screenshots, saved locally so the back cover works offline.
  const { shots } = await articleImages(art.title);
  fs.mkdirSync(outDir, { recursive: true });
  for (const [i, u] of shots.slice(0, 4).entries()) {
    const file = `ss-${i + 1}${path.extname(new URL(u).pathname).toLowerCase() || '.jpg'}`;
    try { if (await save(u, path.join(outDir, file))) out.shots.push(`${assetPrefix}/${file}`); } catch { /* skip */ }
  }
  return out;
}

// Possible matches for the cover picker: video game articles with a cover image.
async function wikiCandidates(term, max = 4) {
  const s = await json(`${WP}action=query&list=search&srlimit=10&srsearch=${encodeURIComponent(`${term} video game`)}`);
  const titles = (s.query?.search || []).map((x) => x.title);
  if (!titles.length) return [];
  const p = await json(`${WP}action=query&redirects=1&prop=description&titles=${encodeURIComponent(titles.join('|'))}`);
  const pages = new Map((p.query?.pages || []).map((pg) => [pg.title, pg]));
  const games = titles.filter((t) => {
    const d = (pages.get(t)?.description || '').toLowerCase();
    return /video game/.test(d) && !/series|franchise|character|list of/.test(d);
  }).slice(0, max);
  const out = [];
  for (const t of games) {
    try {
      const { cover } = await articleImages(t);
      if (cover) out.push({ source: 'wiki', id: t, name: t, urls: [cover], note: pages.get(t)?.description || '' });
    } catch { /* skip */ }
  }
  return out;
}

module.exports = { findArticle, wikiCover, wikiDetails, wikiCandidates };
