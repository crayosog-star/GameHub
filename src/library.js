'use strict';
const fs = require('fs');
const path = require('path');
const steam = require('./scanners/steam');
const epic = require('./scanners/epic');
const gog = require('./scanners/gog');
const xbox = require('./scanners/xbox');
const ea = require('./scanners/ea');
const ubisoft = require('./scanners/ubisoft');

function steamArt(g) {
  const base = 'https://cdn.cloudflare.steamstatic.com/steam/apps/' + g.storeId;
  g.art = base + '/library_600x900.jpg';
  g.artWide = base + '/header.jpg';
  const l = steam.localArt(g.storeId);   // local files are tried first by the UI
  g.localTall = l.tall || null; g.localWide = l.wide || null;
}

// Runs every scanner (one failing never blocks the others) and merges the result into one list.
async function scanAll(settings = {}, owned = {}, onProgress = () => {}) {
  const status = {};
  const run = async (key, fn) => {
    try { const r = await fn(); status[key] = r.info; onProgress(key, r); return r; }
    catch (e) { status[key] = 'error: ' + e.message; return { games: [] }; }
  };
  const [st, ep, gg, xb, eaR, ubR] = await Promise.all([
    run('steam', () => steam.scan({ apiKey: settings.steamApiKey, steamId: settings.steamId })),
    run('epic', async () => epic.scan()),
    run('gog', () => gog.scan()),
    run('xbox', () => xbox.scan()),
    run('ea', () => ea.scan()),
    run('ubisoft', () => ubisoft.scan()),
  ]);
  const byId = new Map();
  for (const g of [...st.games, ...ep.games, ...gg.games, ...xb.games, ...eaR.games, ...ubR.games]) byId.set(g.id, g);
  // Owned-game lists from linked accounts: enrich installed games, add the rest as "not installed".
  const add = (g) => {
    const have = byId.get(g.id);
    if (!have) return byId.set(g.id, g);
    for (const k of ['art', 'artWide', 'installUri']) if (!have[k] && g[k]) have[k] = g[k];
    if (g.playtimeMin) have.playtimeMin = g.playtimeMin;
    if (g.lastPlayed) have.lastPlayed = Math.max(have.lastPlayed || 0, g.lastPlayed);
  };
  for (const o of (owned.steam || []).filter((x) => steam.isGame(x.appid, x.name))) add({ id: 'steam:' + o.appid, store: 'steam', storeId: o.appid, name: o.name, installed: false, installDir: null, sizeBytes: 0, playtimeMin: o.playtimeMin, lastPlayed: o.lastPlayed });
  for (const o of owned.epic || []) {
    const q = `${encodeURIComponent(o.namespace)}%3A${encodeURIComponent(o.catalogItemId)}%3A${encodeURIComponent(o.appName)}`;
    add({ id: 'epic:' + o.appName, store: 'epic', storeId: o.appName, name: o.name, installed: false, installDir: null, sizeBytes: 0, lastPlayed: null,
      art: o.art, artWide: o.artWide, launchUri: `com.epicgames.launcher://apps/${q}?action=launch&silent=true`, installUri: `com.epicgames.launcher://apps/${q}?action=install` });
  }
  // EA / Ubisoft: ids differ from the installed copy's ids, so match an installed game of the same store by title
  const nm = (s) => String(s || '').toLowerCase().replace(/[™®©]/g, '').replace(/&/g, 'and').replace(/\b(the|edition|standard|deluxe|ultimate)\b/g, '').replace(/[^a-z0-9]+/g, '');
  const addByName = (store, o, extra) => {
    const have = [...byId.values()].find((g) => g.store === store && nm(g.name) === nm(o.name));
    if (have) { Object.assign(have, { art: have.art || o.art }, extra); if (!have.name || have.name === have.storeId) have.name = o.name; return; }
    byId.set(`${store}:${extra.offerId || extra.uplayId || o.id}`, { id: `${store}:${extra.offerId || extra.uplayId || o.id}`, store, storeId: String(extra.offerId || extra.uplayId || o.id), name: o.name, installed: false, installDir: null, sizeBytes: 0, lastPlayed: null, art: o.art || null, ...extra });
  };
  for (const o of owned.ea || []) addByName('ea', o, { offerId: o.offerId, launchUri: `origin2://game/launch/?offerIds=${encodeURIComponent(o.offerId)}`, installUri: `origin2://game/download?offerId=${encodeURIComponent(o.offerId)}` });
  for (const o of owned.ubisoft || []) addByName('ubisoft', o, o.uplayId ? { uplayId: o.uplayId } : {});
  for (const o of owned.gog || []) add({ id: 'gog:' + o.id, store: 'gog', storeId: o.id, name: o.name, installed: false, installDir: null, sizeBytes: 0, lastPlayed: null, art: o.art });
  for (const [k, v] of Object.entries(owned.notes || {})) status[k] = (status[k] ? status[k].split(';')[0] + ' · ' : '') + v;   // linked: drop the "can't list owned games" hint
  const games = [...byId.values()];
  games.filter((g) => g.store === 'steam').forEach(steamArt);
  return { games, status, steamId: st.steamId || null, scannedAt: Date.now() };
}

function cachePath(dir) { return path.join(dir, 'library-cache.json'); }
function loadCache(dir) { try { return JSON.parse(fs.readFileSync(cachePath(dir), 'utf8')); } catch { return null; } }
function saveCache(dir, lib) { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(cachePath(dir), JSON.stringify(lib)); } catch { /* ignore */ } }

// ---- actions: the renderer only ever sends a game id; URIs/paths are built here from scanned data ----
function actionFor(game, kind, ctx = {}) {
  const s = game.store;
  if (kind === 'launch') {
    if (s === 'steam') return { uri: 'steam://rungameid/' + game.storeId };
    if (s === 'epic') return { uri: game.launchUri };
    if (s === 'ubisoft') return { uri: `uplay://launch/${game.uplayId || game.storeId}/0` };
    if (s === 'ea') {
      if (game.launchUri) return { uri: game.launchUri };
      return game.exe && fs.existsSync(game.exe) ? { run: [game.exe, [], { cwd: game.installDir, detached: true }] } : { error: 'Could not find the EA game executable' };
    }
    if (s === 'xbox') return game.aumid ? { run: ['explorer.exe', ['shell:AppsFolder\\' + game.aumid]] } : { error: 'No launch id found for this Xbox game' };
    if (s === 'gog') {
      const client = gog.galaxyClient();
      if (client) return { run: [client, ['/command=runGame', '/gameId=' + game.storeId, '/path=' + game.installDir]] };
      const exe = game.exe && fs.existsSync(game.exe) ? game.exe : (game.installDir && game.exe ? path.join(game.installDir, game.exe) : null);
      if (exe) return { run: [exe, [], { cwd: game.workingDir || path.dirname(exe), detached: true }] };
      return { error: 'Could not find the GOG game executable' };
    }
  }
  if (kind === 'install') {
    if (s === 'steam') return { uri: 'steam://install/' + game.storeId };
    if (s === 'epic') return { uri: game.installUri || 'com.epicgames.launcher://store/library' };
    if (s === 'gog') return { uri: 'goggalaxy://openGameView/' + game.storeId };
    if (s === 'ubisoft') return { uri: /^\d+$/.test(game.uplayId || game.storeId) ? `uplay://install/${game.uplayId || game.storeId}/0` : 'uplay://' };
    if (s === 'ea') return { uri: game.installUri || 'origin2://library/open' };
    if (s === 'xbox') return { uri: 'ms-windows-store://pdp/?PFN=' + encodeURIComponent(game.storeId) };
  }
  if (kind === 'folder') {
    const target = game.visibleDir || game.installDir;
    if (!game.installed || !target) return { error: 'Not installed — no folder to open' };
    if (!fs.existsSync(target)) return { error: 'Folder no longer exists: ' + target };
    if (game.exe && !game.visibleDir && fs.existsSync(game.exe) && s !== 'xbox') return { reveal: game.exe };
    return { open: target };
  }
  return { error: 'Unknown action' };
}

module.exports = { scanAll, loadCache, saveCache, actionFor, steamArt };
