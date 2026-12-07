'use strict';
// Account linking. Each store's OWN login page is shown in a window; GameHub never sees or stores a password.
//  - Steam: sign in on steamcommunity.com; the session lives in an Electron partition and your own "games" page is read.
//  - Epic / GOG: standard OAuth with the launcher client ids (same unofficial flow Heroic / Legendary / Playnite use);
//    only a refresh token is kept, encrypted with Windows DPAPI via Electron safeStorage.
const { app, BrowserWindow, safeStorage, session } = require('electron');
const fs = require('fs');
const path = require('path');

const dataFile = (n) => path.join(app.getPath('userData'), n);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(dataFile(f), 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.writeFileSync(dataFile(f), JSON.stringify(v)); };

// ---------- encrypted token store ----------
function loadTokens() {
  try { const b = fs.readFileSync(dataFile('tokens.bin')); return JSON.parse(safeStorage.decryptString(b)); } catch { return {}; }
}
function saveTokens(t) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows encryption is unavailable, refusing to store tokens in plain text');
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(dataFile('tokens.bin'), safeStorage.encryptString(JSON.stringify(t)));
}

// ---------- login window helper ----------
function loginWindow(parent, { url, partition, title, onUrl, setup, poll, timeoutMs, onClose }) {
  return new Promise((resolve, reject) => {
    const w = new BrowserWindow({ width: 520, height: 780, parent, modal: !!parent, title, autoHideMenuBar: true, backgroundColor: '#ffffff',
      webPreferences: { partition, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    w.removeMenu();
    let done = false;
    let iv = null, to = null;
    const finish = (err, val) => { if (done) return; done = true; clearInterval(iv); clearTimeout(to); if (!w.isDestroyed()) w.destroy(); err ? reject(err) : resolve(val); };
    if (setup) setup(w);
    if (poll) iv = setInterval(async () => { try { const v = await poll(w); if (v) finish(null, v); } catch (e) { finish(e); } }, 1500);
    if (timeoutMs) to = setTimeout(() => finish(new Error('Sign-in timed out')), timeoutMs);
    const check = async (u) => { try { const v = await onUrl(u, w); if (v) finish(null, v); } catch (e) { finish(e); } };
    w.webContents.on('did-navigate', (_e, u) => check(u));
    w.webContents.on('did-navigate-in-page', (_e, u) => check(u));
    w.webContents.on('did-finish-load', () => check(w.webContents.getURL()));
    w.webContents.on('will-redirect', (_e, u) => check(u));
    w.on('closed', () => { const v = onClose && onClose(); v ? finish(null, v) : finish(new Error('Login window closed')); });
    w.loadURL(url);
  });
}

// ====================== STEAM ======================
const STEAM_GAMES_URL = 'https://steamcommunity.com/my/games/?tab=all';
const STEAM_PARTITION = 'persist:steam';

// Steam's games page (steamcommunity.com/my/games) is server-rendered: the whole library is embedded in the HTML as a
// JSON string inside a script, i.e. ...\"appid\":739630,\"name\":\"Phasmophobia\",\"playtime_forever\":6775,...\"rtime_last_played\":1767934374...
// Names are JSON-escaped inside a JS string, so they are decoded twice.
function parseSteamHtml(html) {
  const re = /\\"appid\\":(\d+),\\"name\\":\\"(.*?)\\"(?:,\\"sort_as\\":\\".*?\\")?,\\"playtime_forever\\":(\d+)(?:,\\"playtime_disconnected\\":\d+)?(?:,\\"rtime_last_played\\":(\d+))?/g;
  const seen = new Map(); let m;
  while ((m = re.exec(html))) {
    let name = m[2];
    try { name = JSON.parse('"' + JSON.parse('"' + m[2] + '"') + '"'); } catch { try { name = JSON.parse('"' + m[2] + '"'); } catch { /* keep raw */ } }
    if (!seen.has(m[1])) seen.set(m[1], { appid: m[1], name, playtimeMin: Number(m[3]) || 0, lastPlayed: Number(m[4]) ? Number(m[4]) * 1000 : null });
  }
  const id = /\\"steamid\\":\\"(\d{17})\\"/.exec(html);
  return { games: [...seen.values()], steamId: id ? id[1] : '' };
}

// Fetches the signed-in games page through the page itself (so it uses the saved Steam session cookies).
async function readSteamPage(w) {
  const html = await w.webContents.executeJavaScript(`fetch(location.href, { credentials: 'include' }).then((r) => r.text())`);
  const r = parseSteamHtml(html);
  if (!r.steamId) { const m = /\/profiles\/(\d{17})\//.exec(w.webContents.getURL()); if (m) r.steamId = m[1]; }
  return r.games.length ? r : null;
}

async function steamLink(parent) {
  const res = await loginWindow(parent, {
    url: 'https://steamcommunity.com/login/home/?goto=' + encodeURIComponent('/my/games/?tab=all'), partition: STEAM_PARTITION, title: 'Sign in to Steam',
    onUrl: async (u, w) => (/steamcommunity\.com\/(id|profiles)\/[^/]+\/games/.test(u) ? readSteamPage(w) : null),
  });
  writeJson('steam-owned.json', { ...res, at: Date.now() });
  return { steamId: res.steamId, count: res.games.length };
}

// Silent refresh through a hidden window using the saved Steam session.
async function steamRefresh() {
  let cached = readJson('steam-owned.json', null);
  if (!cached) {   // never read yet: only continue if a Steam login session was saved by an earlier "Link account"
    const cookies = await session.fromPartition(STEAM_PARTITION).cookies.get({ name: 'steamLoginSecure' }).catch(() => []);
    if (!cookies.length) return null;
    cached = { games: [], steamId: '' };
  }
  const w = new BrowserWindow({ show: false, webPreferences: { partition: STEAM_PARTITION, sandbox: true } });
  try {
    await Promise.race([w.loadURL(STEAM_GAMES_URL), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 20000))]);
    if (!/\/games/.test(w.webContents.getURL())) return { ...cached, expired: true };   // bounced to login
    const r = await readSteamPage(w);
    if (!r || !r.games.length) return { ...cached, stale: true };
    writeJson('steam-owned.json', { ...r, at: Date.now() });
    return r;
  } catch { return { ...cached, stale: true }; }
  finally { if (!w.isDestroyed()) w.destroy(); }
}

// ====================== EPIC ======================
const EPIC = { id: '34a02cf8f4414e29b15921876da36f9a', secret: 'daafbccc737745039dffe53d94fc76cf' };
const EPIC_OAUTH = 'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token';
const basic = (a, b) => 'Basic ' + Buffer.from(a + ':' + b).toString('base64');

async function epicToken(params) {
  const r = await fetch(EPIC_OAUTH, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: basic(EPIC.id, EPIC.secret) },
    body: new URLSearchParams({ ...params, token_type: 'eg1' }) });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error('Epic token error: ' + (j.errorMessage || r.status));
  return j;
}

async function epicLink(parent) {
  const redirect = 'https://www.epicgames.com/id/api/redirect?clientId=' + EPIC.id + '&responseType=code';
  const code = await loginWindow(parent, {
    url: 'https://www.epicgames.com/id/login?redirectUrl=' + encodeURIComponent(redirect), partition: 'persist:epic', title: 'Sign in to Epic Games',
    onUrl: async (u, w) => {
      if (!/epicgames\.com\/id\/api\/redirect/.test(u)) return null;
      const txt = await w.webContents.executeJavaScript('document.body.innerText');
      try { return JSON.parse(txt).authorizationCode || null; } catch { return null; }
    },
  });
  const t = await epicToken({ grant_type: 'authorization_code', code });
  const tokens = loadTokens(); tokens.epic = { refresh: t.refresh_token, refreshExpires: Date.now() + t.refresh_expires * 1000, name: t.displayName, accountId: t.account_id };
  saveTokens(tokens);
  return { name: t.displayName };
}

function mapPool(items, n, fn) {
  const out = []; let i = 0;
  return Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } })).then(() => out);
}

async function epicRefresh() {
  const tokens = loadTokens(); const e = tokens.epic; if (!e) return null;
  let t;
  try { t = await epicToken({ grant_type: 'refresh_token', refresh_token: e.refresh }); }
  catch (err) { return { expired: true, error: err.message, games: [], name: e.name }; }
  tokens.epic = { ...e, refresh: t.refresh_token, refreshExpires: Date.now() + t.refresh_expires * 1000 }; saveTokens(tokens);
  const auth = { Authorization: 'Bearer ' + t.access_token };
  const records = []; let cursor = '';
  do {
    const r = await fetch('https://library-service.live.use1a.on.epicgames.com/library/api/public/items?includeMetadata=true' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), { headers: auth });
    if (!r.ok) throw new Error('Epic library HTTP ' + r.status);
    const j = await r.json(); records.push(...(j.records || [])); cursor = j.responseMetadata && j.responseMetadata.nextCursor;
  } while (cursor);
  // Titles/categories/art come from the catalog service, grouped by namespace; results are cached between runs.
  const cache = readJson('epic-catalog.json', {});
  const byNs = new Map();
  for (const rec of records) { if (cache[rec.catalogItemId]) continue; (byNs.get(rec.namespace) || byNs.set(rec.namespace, []).get(rec.namespace)).push(rec.catalogItemId); }
  await mapPool([...byNs], 8, async ([ns, ids]) => {
    for (let k = 0; k < ids.length; k += 50) {
      const q = ids.slice(k, k + 50).map((i) => 'id=' + i).join('&');
      try {
        const r = await fetch(`https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/namespace/${ns}/bulk/items?${q}&country=US&locale=en-US&includeMainGameDetails=true`, { headers: auth });
        if (!r.ok) continue; const j = await r.json();
        for (const [id, it] of Object.entries(j)) {
          const img = (ty) => ((it.keyImages || []).find((x) => x.type === ty) || {}).url || null;
          cache[id] = { title: it.title, cats: (it.categories || []).map((c) => c.path), dlc: !!it.mainGameItem, tall: img('DieselGameBoxTall'), wide: img('DieselGameBox') || img('Thumbnail') };
        }
      } catch { /* leave uncached; retried next time */ }
    }
  });
  writeJson('epic-catalog.json', cache);
  const games = [];
  for (const rec of records) {
    const c = cache[rec.catalogItemId];
    if (!c || c.dlc || !c.cats.includes('games') || c.cats.includes('addons') || !rec.appName) continue;
    games.push({ appName: rec.appName, namespace: rec.namespace, catalogItemId: rec.catalogItemId, name: c.title, art: c.tall, artWide: c.wide });
  }
  const seen = new Set(); const uniq = games.filter((g) => !seen.has(g.appName) && seen.add(g.appName));
  return { games: uniq, name: e.name };
}

// ====================== GOG ======================
const GOG = { id: '46899977096215655', secret: '9d85c43b1482497dbbce61f6e4aa173a433796eeae2ca8c5f6129f2dc4de46d9', redirect: 'https://embed.gog.com/on_login_success?origin=client' };

async function gogToken(params) {
  const u = new URL('https://auth.gog.com/token');
  for (const [k, v] of Object.entries({ client_id: GOG.id, client_secret: GOG.secret, ...params })) u.searchParams.set(k, v);
  const r = await fetch(u); const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error('GOG token error: ' + (j.error_description || r.status));
  return j;
}

async function gogLink(parent) {
  const auth = 'https://auth.gog.com/auth?client_id=' + GOG.id + '&redirect_uri=' + encodeURIComponent(GOG.redirect) + '&response_type=code&layout=galaxy';
  const code = await loginWindow(parent, {
    url: auth, partition: 'persist:gog', title: 'Sign in to GOG',
    onUrl: async (u) => { const m = /^https:\/\/embed\.gog\.com\/on_login_success\?.*[?&]code=([^&]+)/.exec(u); return m ? decodeURIComponent(m[1]) : null; },
  });
  const t = await gogToken({ grant_type: 'authorization_code', code, redirect_uri: GOG.redirect });
  const tokens = loadTokens(); tokens.gog = { refresh: t.refresh_token, userId: t.user_id }; saveTokens(tokens);
  return { userId: t.user_id };
}

async function gogRefresh() {
  const tokens = loadTokens(); const g = tokens.gog; if (!g) return null;
  let t;
  try { t = await gogToken({ grant_type: 'refresh_token', refresh_token: g.refresh }); }
  catch (err) { return { expired: true, error: err.message, games: [] }; }
  tokens.gog = { ...g, refresh: t.refresh_token }; saveTokens(tokens);
  const headers = { Authorization: 'Bearer ' + t.access_token };
  const games = []; let page = 1, total = 1;
  do {
    const r = await fetch('https://embed.gog.com/account/getFilteredProducts?mediaType=1&page=' + page, { headers });
    if (!r.ok) throw new Error('GOG library HTTP ' + r.status);
    const j = await r.json(); total = j.totalPages || 1;
    for (const p of j.products || []) games.push({ id: String(p.id), name: p.title, art: p.image ? (p.image.startsWith('//') ? 'https:' : '') + p.image + '_392.jpg' : null });
    page++;
  } while (page <= total);
  return { games };
}

// ====================== shared ======================
const extra = require('./accounts-extra')({ readJson, writeJson, loginWindow });
async function link(store, parent) {
  if (store === 'steam') return steamLink(parent);
  if (store === 'epic') return epicLink(parent);
  if (store === 'gog') return gogLink(parent);
  if (store === 'ea') return extra.eaLink(parent);
  if (store === 'ubisoft') return extra.ubiLink(parent);
  throw new Error('Unknown store');
}

async function unlink(store) {
  if (store === 'ea' || store === 'ubisoft') return extra.unlink(store);
  const t = loadTokens(); delete t[store]; if (Object.keys(t).length || fs.existsSync(dataFile('tokens.bin'))) saveTokens(t);
  for (const f of { steam: ['steam-owned.json'], epic: ['epic-catalog.json'], gog: [] }[store] || []) fs.rmSync(dataFile(f), { force: true });
  await session.fromPartition('persist:' + store).clearStorageData();   // forgets the store's login cookies too
}

function status() {
  const t = loadTokens(); const s = readJson('steam-owned.json', null);
  return {
    steam: s ? { linked: true, detail: `${s.games.length} games · ID ${s.steamId}` } : { linked: false },
    epic: t.epic ? { linked: true, detail: t.epic.name || 'linked' } : { linked: false },
    gog: t.gog ? { linked: true, detail: 'linked' } : { linked: false },
    ...extra.status(),
  };
}

// Fetch owned games for every linked store, in parallel; one failure never blocks the others.
async function refreshAll() {
  const out = { steam: [], epic: [], gog: [], ea: [], ubisoft: [], notes: {} };
  await Promise.all([
    steamRefresh().then((r) => { if (r) { out.steam = r.games; if (r.expired) out.notes.steam = 'Steam session expired — link Steam again in Settings'; else out.notes.steam = `${r.games.length} owned` + (r.stale ? ' (cached)' : ''); } })
      .catch((e) => { out.notes.steam = 'error: ' + e.message; }),
    epicRefresh().then((r) => { if (r) { out.epic = r.games; out.notes.epic = r.expired ? 'Epic login expired — link Epic again in Settings' : `${r.games.length} owned`; } })
      .catch((e) => { out.notes.epic = 'error: ' + e.message; }),
    gogRefresh().then((r) => { if (r) { out.gog = r.games; out.notes.gog = r.expired ? 'GOG login expired — link GOG again in Settings' : `${r.games.length} owned`; } })
      .catch((e) => { out.notes.gog = 'error: ' + e.message; }),
    extra.eaRefresh().then((r) => { if (r) { out.ea = r.games; out.notes.ea = r.expired ? 'EA login expired — link EA again in Settings' : `${r.games.length} owned`; } })
      .catch((e) => { out.notes.ea = 'error: ' + e.message; }),
    extra.ubiRefresh().then((r) => { if (r) { out.ubisoft = r.games; out.notes.ubisoft = r.expired ? 'Ubisoft login expired — link Ubisoft again in Settings' : `${r.games.length} owned` + (r.stale ? ' (cached)' : ''); } })
      .catch((e) => { out.notes.ubisoft = 'error: ' + e.message; }),
  ]);
  return out;
}

module.exports = { link, unlink, status, refreshAll, parseSteamHtml };
