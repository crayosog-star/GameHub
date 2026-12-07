'use strict';
// Free-game tracker. All sources are public (no login needed to *see* what is free):
//  - Epic Games Store: the weekly free-games promotion feed (current + upcoming, with exact start/end times)
//  - Steam: store search for 100%-off base games (temporary "free to keep" promotions) + the store page for the end date
//  - GOG: catalog API for 100%-off games (giveaways)
// Claiming needs the user's own signed-in store session, so it happens in an in-app window (see main.js).
const fs = require('fs');
const path = require('path');

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'GameHub', 'Accept-Language': 'en-US' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const norm = (s) => String(s || '').toLowerCase().replace(/[™®©]/g, '').replace(/&/g, 'and').replace(/\b(the|edition|complete|definitive|standard|deluxe)\b/g, '').replace(/[^a-z0-9]+/g, '');
const money = (cents, cur) => (cents == null ? '' : new Intl.NumberFormat('en-US', { style: 'currency', currency: cur || 'USD' }).format(cents / 100));

// ---------- Epic ----------
function parseEpic(json) {
  const els = (json && json.data && json.data.Catalog && json.data.Catalog.searchStore && json.data.Catalog.searchStore.elements) || [];
  const out = [];
  for (const e of els) {
    if (/ADD_ON|DLC|EDITOR/i.test(e.offerType || '')) continue;
    const promo = e.promotions || {};
    const win = (arr) => ((arr && arr[0] && arr[0].promotionalOffers) || [])[0];
    const cur = win(promo.promotionalOffers), up = win(promo.upcomingPromotionalOffers);
    const tp = (e.price && e.price.totalPrice) || {};
    const isFreeNow = cur && (cur.discountSetting ? cur.discountSetting.discountPercentage === 0 : tp.discountPrice === 0) && tp.originalPrice > 0;
    const isFreeSoon = up && up.discountSetting && up.discountSetting.discountPercentage === 0;
    if (!isFreeNow && !isFreeSoon) continue;
    const w = isFreeNow ? cur : up;
    const imgs = e.keyImages || []; const pick = (...t) => { for (const x of t) { const f = imgs.find((k) => k.type === x); if (f) return f.url; } return null; };
    const slug = ((e.offerMappings || []).find((m) => m.pageSlug) || {}).pageSlug || (e.productSlug && !/^[0-9a-f]{32}$/.test(e.productSlug) ? e.productSlug.replace(/\/home$/, '') : null) || (e.catalogNs && e.catalogNs.mappings && e.catalogNs.mappings[0] && e.catalogNs.mappings[0].pageSlug) || null;
    const mystery = /mystery game/i.test(e.title || '');
    out.push({
      id: 'epic:' + e.id, store: 'epic', title: e.title, status: isFreeNow ? 'free' : 'upcoming', mystery,
      art: pick('OfferImageTall'), artWide: pick('OfferImageWide', 'DieselStoreFrontWide', 'Thumbnail'),
      startsAt: Date.parse(w.startDate) || null, endsAt: Date.parse(w.endDate) || null,
      originalPrice: tp.originalPrice > 0 ? money(tp.originalPrice, tp.currencyCode) : '',
      url: slug && !mystery ? `https://store.epicgames.com/en-US/p/${slug}` : 'https://store.epicgames.com/en-US/free-games',
      description: e.description || '',
    });
  }
  return out;
}
async function fetchEpic() {
  return parseEpic(await getJson('https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US'));
}

// ---------- Steam ----------
function parseSteamSearch(html) {
  const out = [];
  for (const m of String(html || '').matchAll(/<a [^>]*data-ds-appid="(\d+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const blk = m[2];
    const disc = /data-discount="(-?\d+)"/.exec(blk);
    const name = /class="title">([^<]+)</.exec(blk);
    if (!disc || Number(disc[1]) !== -100 || !name) continue;
    const orig = /<strike>([^<]+)<\/strike>/.exec(blk);
    out.push({ appid: m[1], title: name[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'"), originalPrice: orig ? orig[1].trim() : '' });
  }
  return out;
}
async function fetchSteam() {
  const j = await getJson('https://store.steampowered.com/search/results/?query&start=0&count=50&category1=998&maxprice=free&specials=1&infinite=1&json=1');
  const found = parseSteamSearch(j.results_html);
  const out = [];
  for (const f of found.slice(0, 12)) {
    let endsText = '';
    try {
      const r = await fetch('https://store.steampowered.com/app/' + f.appid + '/', { headers: { Cookie: 'birthtime=0; wants_mature_content=1; lastagecheckage=1-0-1990', 'User-Agent': 'GameHub' }, signal: AbortSignal.timeout(12000) });
      const m = /Offer ends ([^<.]+(?:\.\d+)?[^<.]*)\./.exec(await r.text()); endsText = m ? m[1].trim() : '';
    } catch { /* end date optional */ }
    out.push({ id: 'steam:' + f.appid, store: 'steam', title: f.title, status: 'free', mystery: false, art: `https://cdn.cloudflare.steamstatic.com/steam/apps/${f.appid}/library_600x900.jpg`,
      artWide: `https://cdn.cloudflare.steamstatic.com/steam/apps/${f.appid}/header.jpg`, startsAt: null, endsAt: null, endsText, originalPrice: f.originalPrice, url: `https://store.steampowered.com/app/${f.appid}/`, description: '' });
  }
  return out;
}

// ---------- GOG ----------
async function fetchGog() {
  const j = await getJson('https://catalog.gog.com/v1/catalog?limit=24&price=between:0,0&discounted=eq:true&order=desc:trending&productType=in:game,pack&page=1&countryCode=US&locale=en-US&currencyCode=USD');
  return (j.products || []).filter((p) => p.price && /^\$?0(\.00)?$/.test(String(p.price.final || '').replace(/[^0-9.$]/g, '')) && p.price.base && !/^\$?0(\.00)?$/.test(String(p.price.base).replace(/[^0-9.$]/g, '')))
    .map((p) => ({ id: 'gog:' + p.id, store: 'gog', title: p.title, status: 'free', mystery: false, art: (p.coverVertical || '') || null, artWide: (p.coverHorizontal || '') || null, startsAt: null, endsAt: null,
      endsText: '', originalPrice: String(p.price.base), url: p.storeLink || 'https://www.gog.com/en/games?priceRange=0,0&discounted=true', description: '' }));
}

// ---------- GamerPower (aggregator: Steam keys, itch.io, IndieGala, Ubisoft, Prime, Epic mobile...) ----------
// https://www.gamerpower.com/api — public, no key. Used for everything the direct sources above don't cover.
const GP_STORE = [[/epic/i, 'epic'], [/steam/i, 'steam'], [/gog/i, 'gog'], [/itch/i, 'itch'], [/indiegala/i, 'indiegala'], [/ubisoft|uplay/i, 'ubisoft'], [/origin|ea app|ea play/i, 'ea'], [/xbox/i, 'xbox'], [/prime/i, 'prime']];
function parseGamerPower(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (x.status && x.status !== 'Active') continue;
    if (x.type && x.type !== 'Game') continue;
    const plat = String(x.platforms || '');
    if (!/PC|Steam|Epic|GOG|Itch|DRM|Xbox|Ubisoft|Origin|Prime/i.test(plat) || (/Android|iOS/i.test(plat) && !/PC|Steam|Epic|GOG|Itch|DRM/i.test(plat))) continue;   // PC games only
    const paren = (/\(([^)]*)\)\s*(?:Key\s*)?Giveaway\s*$/i.exec(x.title || '') || [])[1] || '';   // e.g. "Game (IndieGala) Giveaway" -> IndieGala
    const pick = (text) => (GP_STORE.find(([re]) => re.test(text)) || [null, null])[1];
    const store = pick(paren) || pick(plat) || 'other';
    const title = String(x.title || '').replace(/\s*\([^)]*\)\s*(?:Key\s*)?Giveaway\s*$/i, '').replace(/\s*(?:Key\s*)?Giveaway\s*$/i, '').trim();
    const end = x.end_date && x.end_date !== 'N/A' ? Date.parse(String(x.end_date).replace(' ', 'T') + 'Z') : null;
    out.push({ id: 'gp:' + x.id, store, platformLabel: plat.replace(/^PC,?s*/, '') || 'PC', title, status: 'free', mystery: false, source: 'gamerpower', art: x.thumbnail || x.image || null, artWide: x.image || x.thumbnail || null,
      startsAt: null, endsAt: end && !isNaN(end) ? end : null, originalPrice: x.worth && x.worth !== 'N/A' ? x.worth : '', url: x.open_giveaway_url || x.gamerpower_url, description: x.description || '', howTo: x.instructions || '' });
  }
  return out;
}
async function fetchGamerPower() { return parseGamerPower(await getJson('https://www.gamerpower.com/api/giveaways?type=game&sort-by=date')); }

// ---------- combine ----------
async function fetchAll() {
  const res = await Promise.allSettled([fetchEpic(), fetchSteam(), fetchGog(), fetchGamerPower()]);
  const names = ['epic', 'steam', 'gog', 'gamerpower'];
  const items = [], errors = {};
  res.forEach((r, i) => { if (r.status === 'fulfilled') items.push(...r.value); else errors[names[i]] = r.reason && r.reason.message; });
  // the same game can come from a direct source and from GamerPower: keep the direct one (exact end time)
  const seen = new Set(); const uniq = [];
  for (const it of [...items.filter((i) => i.source !== 'gamerpower'), ...items.filter((i) => i.source === 'gamerpower')]) { const k = norm(it.title); if (it.mystery || !seen.has(k)) { seen.add(k); uniq.push(it); } }
  return { items: uniq, errors, fetchedAt: Date.now() };
}

// Mark which free games the user already has (by title, within the same store) using the scanned library.
function markOwned(items, games) {
  const have = new Set(games.filter((g) => !g.installed || true).map((g) => g.store + ':' + norm(g.name)));
  const installed = new Set(games.filter((g) => g.installed).map((g) => g.store + ':' + norm(g.name)));
  return items.map((it) => ({ ...it, owned: have.has(it.store + ':' + norm(it.title)), installed: installed.has(it.store + ':' + norm(it.title)) }));
}

const file = (dir) => path.join(dir, 'free-games.json');
const load = (dir) => { try { return JSON.parse(fs.readFileSync(file(dir), 'utf8')); } catch { return null; } };
const save = (dir, v) => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file(dir), JSON.stringify(v)); } catch { /* ignore */ } };

module.exports = { fetchAll, parseGamerPower, parseEpic, parseSteamSearch, markOwned, load, save, norm };
