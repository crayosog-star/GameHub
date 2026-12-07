'use strict';
// Game "About" info: description, genres, developer, release date and recent updates.
//  - Steam games (and Epic/GOG/Xbox games matched to a Steam app): Steam store appdetails + official news feed (no key needed).
//  - GOG games: GOG's public product API (description + changelog).
//  - Epic / Xbox: the description the launcher/package already ships locally.
// Cached 12 h in userData/details-cache.json.
const fs = require('fs');
const path = require('path');

const TTL = 12 * 3600e3;
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…' };
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const strip = (html) => decode(String(html || '').replace(/<(br|\/p|\/li|\/h\d)\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
// Steam news uses BBCode + {STEAM_CLAN_IMAGE} placeholders
const stripBb = (t) => decode(String(t || '').replace(/\{[A-Z_]+\}\S*/g, ' ').replace(/\[img\][\s\S]*?\[\/img\]/gi, ' ').replace(/\[url=[^\]]*\]([\s\S]*?)\[\/url\]/gi, '$1')
  .replace(/\[\/?[a-z0-9*]+(?:[=\s][^\]]*)?\]/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const clip = (s, n) => (s.length > n ? s.slice(0, s.lastIndexOf(' ', n) > n * 0.6 ? s.lastIndexOf(' ', n) : n).trimEnd() + '…' : s);

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'GameHub' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

async function steamInfo(appid) {
  const [d, n] = await Promise.all([
    getJson(`https://store.steampowered.com/api/appdetails?appids=${appid}&l=english`).catch(() => null),
    getJson(`https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${appid}&count=6&maxlength=0&feeds=steam_community_announcements`).catch(() => null),
  ]);
  const data = d && d[appid] && d[appid].success ? d[appid].data : null;
  const items = (n && n.appnews && n.appnews.newsitems) || [];
  return {
    description: data ? strip(data.short_description || data.about_the_game) : '',
    genres: data ? (data.genres || []).map((g) => g.description).slice(0, 4) : [],
    developer: data ? (data.developers || []).join(', ') : '',
    released: data && data.release_date && !data.release_date.coming_soon ? data.release_date.date : (data && data.release_date && data.release_date.date ? 'Coming ' + data.release_date.date : ''),
    updates: items.slice(0, 4).map((i) => ({ title: i.title, date: i.date * 1000, summary: clip(stripBb(i.contents), 220), url: `https://store.steampowered.com/news/app/${appid}/view/${i.gid}` })),
    updatesLabel: 'Latest announcements (Steam)',
    storeUrl: 'https://store.steampowered.com/app/' + appid,
  };
}

async function gogInfo(id) {
  const j = await getJson(`https://api.gog.com/products/${id}?expand=description,changelog&locale=en-US`);
  const desc = strip((j.description && (j.description.lead || j.description.full)) || '');
  const log = strip(j.changelog || '');
  return {
    description: clip(desc, 700), genres: [], developer: '',
    released: j.release_date ? String(j.release_date).slice(0, 10) : '',
    updates: log ? [{ title: 'Latest changelog', date: null, summary: clip(log, 420), url: j.links && j.links.product_card }] : [],
    updatesLabel: 'Changelog (GOG)', storeUrl: j.links && j.links.product_card,
  };
}

async function build(game) {
  const out = { description: game.desc ? clip(strip(game.desc), 700) : '', genres: [], developer: '', released: '', updates: [], updatesLabel: '', storeUrl: null };
  const steamId = game.store === 'steam' ? game.storeId : game.steamAppId;
  let extra = null;
  if (game.store === 'gog' && /^\d+$/.test(game.storeId)) extra = await gogInfo(game.storeId).catch(() => null);
  else if (steamId) extra = await steamInfo(steamId).catch(() => null);
  if (extra) {
    if (extra.description && (!out.description || game.store === 'steam' || game.store === 'gog')) out.description = extra.description;
    Object.assign(out, { genres: extra.genres, developer: extra.developer, released: extra.released, updates: extra.updates, updatesLabel: extra.updatesLabel, storeUrl: extra.storeUrl });
  }
  if (game.lastUpdated) out.lastUpdatedLocal = game.lastUpdated;
  return out;
}

async function getDetails(game, dir) {
  const file = path.join(dir, 'details-cache.json');
  let cache = {}; try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none */ }
  const c = cache[game.id];
  if (c && Date.now() - c.at < TTL && (c.data.description || c.data.updates.length)) return { ...c.data, lastUpdatedLocal: game.lastUpdated || null };
  const data = await build(game);
  if (data.description || data.updates.length) { cache[game.id] = { at: Date.now(), data }; try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(cache)); } catch { /* ignore */ } }
  return data;
}

// Only https links to these stores may be opened from the UI.
const OK_HOSTS = /^(store\.steampowered\.com|steamcommunity\.com|www\.gog\.com|gog\.com|www\.gamerpower\.com|www\.epicgames\.com|store\.epicgames\.com|www\.xbox\.com|apps\.microsoft\.com)$/;
function safeUrl(u) { try { const x = new URL(u); return x.protocol === 'https:' && OK_HOSTS.test(x.hostname) ? x.href : null; } catch { return null; } }

module.exports = { getDetails, safeUrl, strip, stripBb, clip };
