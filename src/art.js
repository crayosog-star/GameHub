'use strict';
// Finds cover art online for games that have none (instead of showing a letter tile).
//  - Steam games with no cached art: the Steam store's appdetails header image (covers newer hashed-path apps).
//  - Epic / GOG / Xbox games with none: exact-title match in the public Steam store search -> its CDN artwork.
// Results (including misses) are cached in userData/art-cache.json so each game is looked up once.
const fs = require('fs');
const path = require('path');

const norm = (s) => String(s || '').toLowerCase().replace(/[™®©]/g, '').replace(/\b(the|edition|game of the year|goty|definitive|deluxe|complete|standard)\b/g, '')
  .replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'GameHub' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const cdn = (id) => ({ steamAppId: String(id), art: `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/library_600x900.jpg`, artWide: `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/header.jpg` });

async function steamDetails(appid) {
  const j = await getJson(`https://store.steampowered.com/api/appdetails?appids=${appid}&filters=basic`);
  const d = j[appid] && j[appid].success && j[appid].data;
  return d && d.header_image ? { artWide: d.header_image.split('?')[0] + (d.header_image.includes('?') ? '?' + d.header_image.split('?')[1] : ''), art: null } : null;
}
async function steamSearch(name) {
  const j = await getJson('https://store.steampowered.com/api/storesearch/?cc=us&l=en&term=' + encodeURIComponent(name));
  const want = norm(name);
  const hit = (j.items || []).find((i) => i.type === 'app' && norm(i.name) === want);
  return hit ? cdn(hit.id) : null;
}

function mapPool(items, n, fn) { let i = 0; return Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); })); }

const WEEK = 7 * 864e5;
// Mutates games in place; returns true when anything changed. `hasLocal(g)` says whether the game already has usable art.
async function resolve(games, dir, hasArt) {
  const file = path.join(dir, 'art-cache.json');
  let cache = {}; try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  let changed = false;
  const todo = [];
  for (const g of games) {
    const c = cache[g.id];
    if (c && c.art !== undefined && (c.art || c.artWide)) {
      const sid = c.steamAppId || (/apps\/(\d+)\//.exec(c.art || c.artWide || '') || [])[1];
      if (sid && g.store !== 'steam' && g.steamAppId !== sid) { g.steamAppId = sid; changed = true; }   // lets the About panel pull Steam info for non-Steam copies
      if (!hasArt(g, true)) { Object.assign(g, { art: c.art || g.art, artWide: c.artWide || g.artWide }); changed = true; } continue; }
    if (c && c.miss && Date.now() - c.miss < WEEK) continue;
    if (!hasArt(g, false)) todo.push(g);
  }
  await mapPool(todo, 4, async (g) => {
    try {
      const r = g.store === 'steam' ? await steamDetails(g.storeId) : await steamSearch(g.name);
      if (r) { cache[g.id] = r; if (r.steamAppId && g.store !== 'steam') g.steamAppId = r.steamAppId; Object.assign(g, { art: r.art || g.art, artWide: r.artWide || g.artWide }); changed = true; }
      else cache[g.id] = { miss: Date.now() };
    } catch { /* offline / rate limited: try again next scan */ }
  });
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(cache)); } catch { /* ignore */ }
  return changed;
}

module.exports = { resolve, norm };
