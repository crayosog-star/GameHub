'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFile } = require('child_process');
const { parseVdf } = require('./vdf');

// Steam "apps" that are not games (runtimes, redistributables, Proton, SDKs, dedicated servers' tooling)
const NOT_GAMES = new Set(['228980', '1007', '1070560', '1391110', '1493710', '1628350', '1826330', '2180100', '250820', '365670', '431960', '223850', '1113280', '1161040']);
const NOT_GAME_NAME = /^(Steamworks Common Redistributables|Proton\b|Steam Linux Runtime|Steam Controller Configs|Wallpaper Engine\b.*Tools|SteamVR\b)/i;

function steamRoot() {
  const candidates = [];
  const queries = ['HKCU\\Software\\Valve\\Steam', 'HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam'];
  return new Promise((resolve) => {
    let pending = queries.length;
    const done = () => {
      if (--pending > 0) return;
      candidates.push('C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam');
      resolve(candidates.find((c) => fs.existsSync(path.join(c, 'steamapps'))) || null);
    };
    queries.forEach((q) => execFile('reg', ['query', q], { windowsHide: true }, (err, out) => {
      if (!err) {
        const m = /(?:SteamPath|InstallPath)\s+REG_SZ\s+(.+)/.exec(out);
        if (m) candidates.unshift(path.normalize(m[1].trim()));
      }
      done();
    }));
  });
}

// Steam keeps its own copy of every game's artwork in appcache\librarycache\<appid>\<hash>\*.jpg (works offline, and
// covers newer apps whose images aren't at the old CDN paths).
let cacheRoot = null;
function localArt(appid) {
  if (!cacheRoot) return {};
  const base = path.join(cacheRoot, 'appcache', 'librarycache', String(appid));
  const found = {};
  const walk = (dir, depth) => {
    let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 2) walk(p, depth + 1); }
      else found[e.name] = p;
    }
  };
  walk(base, 0);
  return { tall: found['library_600x900.jpg'] || found['library_capsule.jpg'] || null, wide: found['library_header.jpg'] || found['header.jpg'] || found['library_hero.jpg'] || null };
}

function libraryFolders(root) {
  const set = new Set([path.join(root, 'steamapps')]);
  try {
    const vdf = parseVdf(fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8'));
    const lf = vdf.libraryfolders || vdf.LibraryFolders || {};
    for (const k of Object.keys(lf)) {
      const e = lf[k];
      const p = typeof e === 'string' ? e : e && e.path;
      if (p) set.add(path.join(path.normalize(p), 'steamapps'));
    }
  } catch { /* ignore */ }
  return [...set].filter((d) => fs.existsSync(d));
}

function scanInstalled(root) {
  const games = [];
  const libs = libraryFolders(root);
  for (const lib of libs) {
    let files = [];
    try { files = fs.readdirSync(lib).filter((f) => /^appmanifest_\d+\.acf$/.test(f)); } catch { continue; }
    for (const f of files) {
      try {
        const st = parseVdf(fs.readFileSync(path.join(lib, f), 'utf8')).AppState;
        if (!st || !st.appid || !st.name) continue;
        const appid = String(st.appid);
        if (NOT_GAMES.has(appid) || NOT_GAME_NAME.test(st.name)) continue;
        const flags = Number(st.StateFlags || 0);
        const installDir = path.join(lib, 'common', st.installdir || '');
        games.push({
          id: 'steam:' + appid, store: 'steam', storeId: appid, name: st.name,
          installed: (flags & 4) === 4 && fs.existsSync(installDir),
          partial: (flags & 4) !== 4,   // downloading / updating / paused
          installDir, sizeBytes: Number(st.SizeOnDisk || 0),
          lastPlayed: Number(st.LastPlayed || 0) * 1000 || null,
          lastUpdated: Number(st.LastUpdated || 0) * 1000 || null,   // when Steam last patched it on this PC
        });
      } catch { /* skip broken manifest */ }
    }
  }
  return { games, libs };
}

// Most recently used Steam account (SteamID64), read locally from loginusers.vdf — no login needed.
function localSteamId(root) {
  try {
    const u = parseVdf(fs.readFileSync(path.join(root, 'config', 'loginusers.vdf'), 'utf8')).users || {};
    const ids = Object.keys(u);
    return ids.find((id) => u[id].MostRecent === '1') || ids[0] || null;
  } catch { return null; }
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'GameHub' } }, (res) => {
      let b = ''; res.on('data', (d) => (b += d));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('Steam API HTTP ' + res.statusCode + (res.statusCode === 403 ? ' (wrong API key?)' : '')));
        try { resolve(JSON.parse(b)); } catch (e) { reject(e); }
      });
    }).on('error', reject).setTimeout(15000, function () { this.destroy(new Error('Steam API timeout')); });
  });
}

// Needs the user's own Steam Web API key + SteamID64, and the profile's "Game details" must be public.
async function fetchOwned(apiKey, steamId) {
  const url = 'https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=' + encodeURIComponent(apiKey) +
    '&steamid=' + encodeURIComponent(steamId) + '&include_appinfo=1&include_played_free_games=1&format=json';
  const j = await getJson(url);
  const list = (j.response && j.response.games) || [];
  if (!list.length) throw new Error('Steam returned no games — is the profile\'s "Game details" set to Public?');
  return list.map((g) => ({
    id: 'steam:' + g.appid, store: 'steam', storeId: String(g.appid), name: g.name || ('App ' + g.appid),
    installed: false, installDir: null, sizeBytes: 0,
    lastPlayed: g.rtime_last_played ? g.rtime_last_played * 1000 : null,
    playtimeMin: g.playtime_forever || 0,
  })).filter((g) => !NOT_GAMES.has(g.storeId));
}

async function scan(opts = {}) {
  const root = opts.root || (await steamRoot());
  if (!root) return { games: [], info: 'Steam not found', steamId: null };
  cacheRoot = root;
  const { games: raw, libs } = scanInstalled(root);
  const steamId = opts.steamId || localSteamId(root);
  const byId = new Map();
  for (const g of raw) { const o = byId.get(g.id); if (!o || (g.installed && !o.installed)) byId.set(g.id, g); }   // same app in two libraries: keep the installed copy
  let info = `${byId.size} installed in ${libs.length} librar${libs.length === 1 ? 'y' : 'ies'}`;
  if (opts.apiKey && steamId) {
    try {
      const owned = await fetchOwned(opts.apiKey, steamId);
      for (const o of owned) {
        const have = byId.get(o.id);
        if (have) { have.playtimeMin = o.playtimeMin; have.lastPlayed = Math.max(have.lastPlayed || 0, o.lastPlayed || 0) || null; }
        else byId.set(o.id, o);
      }
      info += `, ${owned.length} owned via Web API`;
    } catch (e) { info += '; owned-games lookup failed: ' + e.message; }
  } else if (!opts.apiKey) info += '; add a Steam Web API key in Settings to list owned-but-not-installed games';
  const out = [...byId.values()];
  return { games: out, info, steamId, libs };
}

const isGame = (appid, name) => !NOT_GAMES.has(String(appid)) && !NOT_GAME_NAME.test(name || '');
module.exports = { isGame, localArt, scan, scanInstalled, libraryFolders, localSteamId, steamRoot, fetchOwned };
