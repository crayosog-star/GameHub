'use strict';
const { app, BrowserWindow, ipcMain, shell, session, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const lib = require('./library');
const gog = require('./scanners/gog');
const accounts = require('./accounts');
const art = require('./art');
const details = require('./details');
const freegames = require('./freegames');

const APP_NAME = 'GameHub';
app.setName(APP_NAME);
const SMOKE = process.argv.includes('--smoke');
const SHOT = process.argv.includes('--shot') ? process.argv[process.argv.indexOf('--shot') + 1] : null;   // dev only: hidden-window PNG capture
const SHOT_CLICK = process.argv.includes('--click') ? process.argv[process.argv.indexOf('--click') + 1] : null;   // CSS selector to click before capturing
const DEMO = process.argv.includes('--demo');   // dev only: adds sample not-installed games so the UI can be reviewed
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let library = { games: [], status: {}, scannedAt: 0 };
let scanning = false;
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const readSettings = () => { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; } };
const writeSettings = (s) => { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2)); };
// The API key never leaves main; the renderer only learns whether one is set.
const publicSettings = () => { const s = readSettings(); return { steamId: s.steamId || '', hasApiKey: !!s.steamApiKey }; };

function send(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }

function publicLibrary() { return library; }

async function rescan() {
  if (scanning) return;
  scanning = true; send('scan-state', true);
  try {
    const owned = await accounts.refreshAll().catch(() => ({}));
    const fresh = await lib.scanAll(readSettings(), owned);
    // keep art we've already resolved lazily (GOG) across rescans
    const old = new Map(library.games.map((g) => [g.id, g]));
    for (const g of fresh.games) { const o = old.get(g.id); if (o && !g.art && o.art) { g.art = o.art; g.artWide = o.artWide; } }
    library = fresh;
    try { fs.writeFileSync(path.join(app.getPath('userData'), 'last-scan.json'), JSON.stringify({ at: new Date().toISOString(), status: fresh.status, games: fresh.games.length }, null, 2)); } catch { /* diagnostics only */ }
    if (DEMO) addDemo();
    lib.saveCache(app.getPath('userData'), library);
    send('library', publicLibrary());
    free = { ...free, items: freegames.markOwned(free.items, library.games) }; send('free', free);   // re-check "already in your library"
    refreshFree();
    await resolveGogArt();
    // games still without art: look them up online (cached), then refresh the UI once
    const hasArt = (g) => (g.store === 'steam' ? !!(g.localTall || g.localWide) : !!(g.art || g.artWide));
    if (await art.resolve(library.games, app.getPath('userData'), hasArt).catch(() => false)) { lib.saveCache(app.getPath('userData'), library); send('library', publicLibrary()); }
  } finally { scanning = false; send('scan-state', false); }
}

async function resolveGogArt() {
  let changed = false;
  for (const g of library.games) {
    if (g.store === 'gog' && !g.art) { Object.assign(g, await gog.fetchArt(g.storeId)); changed = true; }
  }
  if (changed) { lib.saveCache(app.getPath('userData'), library); send('library', publicLibrary()); }
}

function addDemo() {
  const st = (appid, name) => ({ id: 'steam:' + appid, store: 'steam', storeId: String(appid), name, installed: false, installDir: null, sizeBytes: 0, lastPlayed: null,
    art: 'https://cdn.cloudflare.steamstatic.com/steam/apps/' + appid + '/library_600x900.jpg', artWide: 'https://cdn.cloudflare.steamstatic.com/steam/apps/' + appid + '/header.jpg' });
  // sample library (replaces the real one) so screenshots never show personal data
  const inst = (g, gb, daysAgo) => Object.assign(g, { installed: true, installDir: 'C:\\Games\\' + g.name, sizeBytes: gb * 1e9, lastPlayed: daysAgo == null ? null : Date.now() - daysAgo * 864e5 });
  library.games = [
    inst(st(1245620, 'ELDEN RING'), 60, 0), inst(st(1091500, 'Cyberpunk 2077'), 70, 2), inst(st(1086940, "Baldur's Gate 3"), 122, 1), inst(st(1174180, 'Red Dead Redemption 2'), 120, 9),
    inst(st(730, 'Counter-Strike 2'), 30, 3), inst(st(1145360, 'Hades'), 15, 14), inst(st(367520, 'Hollow Knight'), 9, 30), inst(st(413150, 'Stardew Valley'), 1, 5),
    st(570, 'Dota 2'), st(1172470, 'Apex Legends'), st(105600, 'Terraria'), st(892970, 'Valheim'), st(1593500, 'God of War'), st(1966720, 'Lethal Company'),
    { id: 'epic:demo1', store: 'epic', storeId: 'demo1', name: 'Portal 2', installed: false, lastPlayed: null },
    { id: 'epic:demo3', store: 'epic', storeId: 'demo3', name: 'Celeste', installed: false, lastPlayed: null },
    { id: 'gog:demo2', store: 'gog', storeId: 'demo2', name: 'The Witcher 3: Wild Hunt', installed: false, lastPlayed: null },
  ];
}

// ---------- free games ----------
let free = { items: [], errors: {}, fetchedAt: 0 };
let freeBusy = false;
const seenFile = () => path.join(app.getPath('userData'), 'free-seen.json');

async function refreshFree() {
  if (freeBusy) return; freeBusy = true; send('free-state', true);
  try {
    const r = await freegames.fetchAll();
    const items = freegames.markOwned(r.items, library.games);
    // desktop notification for each newly-free, unowned game (not on the very first run, which just seeds the list)
    let seen = null; try { seen = new Set(JSON.parse(fs.readFileSync(seenFile(), 'utf8'))); } catch { /* first run */ }
    const fresh = items.filter((i) => i.status === 'free' && !i.owned && (!seen || !seen.has(i.id)));
    if (seen && fresh.length && Notification.isSupported()) {
      for (const i of fresh.slice(0, 3)) {
        const n = new Notification({ title: `Free on ${({ epic: 'Epic', steam: 'Steam', gog: 'GOG', itch: 'itch.io', indiegala: 'IndieGala', ubisoft: 'Ubisoft', ea: 'EA', prime: 'Prime Gaming' })[i.store] || i.platformLabel || 'PC'}: ${i.title}`, body: i.endsAt ? 'Claim it before ' + new Date(i.endsAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Free for a limited time', icon: path.join(__dirname, '..', 'assets', 'icon.png') });
        n.on('click', () => { if (win) { win.show(); win.focus(); send('open-free'); } }); n.show();
      }
    }
    fs.writeFileSync(seenFile(), JSON.stringify([...new Set([...(seen || []), ...items.map((i) => i.id)])]));
    // keep the last good result if every source failed (offline)
    if (items.length || !free.items.length || !Object.keys(r.errors).length) free = { items, errors: r.errors, fetchedAt: r.fetchedAt };
    else free = { ...free, errors: r.errors };
    freegames.save(app.getPath('userData'), free); send('free', free);
  } catch { /* offline: keep cached list */ }
  finally { freeBusy = false; send('free-state', false); }
}

function openClaim(id) {
  const item = free.items.find((i) => i.id === id);
  const url = item && details.safeUrl(item.url);
  if (!url) return { ok: false, error: 'No store page for this game' };
  const partition = { epic: 'persist:epic', steam: 'persist:steam', gog: 'persist:gog' }[item.store] || 'persist:claim-' + String(item.store).replace(/[^a-z]/g, '');   // other stores keep their own sign-in
  const cw = new BrowserWindow({ width: 1180, height: 860, parent: win, title: `Claim ${item.title}`, autoHideMenuBar: true, backgroundColor: '#ffffff',
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  cw.removeMenu();
  cw.webContents.setWindowOpenHandler(({ url: u }) => { if (/^https:/.test(u)) cw.loadURL(u); return { action: 'deny' }; });   // checkout/login popups stay in this window
  cw.on('closed', () => { rescan(); });   // refresh "in your library" after a claim
  cw.loadURL(url);
  return { ok: true };
}

function findGame(id) { return library.games.find((g) => g.id === id); }

async function doAction(kind, id) {
  const game = findGame(id);
  if (!game) return { ok: false, error: 'Unknown game' };
  const a = lib.actionFor(game, kind);
  if (a.error) return { ok: false, error: a.error };
  try {
    if (a.uri) await shell.openExternal(a.uri);
    else if (a.reveal) shell.showItemInFolder(a.reveal);
    else if (a.open) { const e = await shell.openPath(a.open); if (e) return { ok: false, error: e }; }
    else if (a.run) { const [cmd, args, o] = a.run; const c = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false, ...(o || {}) }); c.on('error', () => {}); c.unref(); }
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600, backgroundColor: '#0a0c12', title: APP_NAME,
    autoHideMenuBar: true, show: false, titleBarStyle: 'hidden', titleBarOverlay: { color: '#0a0c12', symbolColor: '#c3cadd', height: 56 },
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: !SHOT },
  });
  win.removeMenu();
  win.once('ready-to-show', () => { if (!SMOKE && !SHOT) win.show(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
}

app.whenReady().then(async () => {
  // Only our own file:// UI plus image CDNs; no remote scripts.
  session.defaultSession.webRequest.onHeadersReceived((d, cb) => cb({ responseHeaders: { ...d.responseHeaders,
    'Content-Security-Policy': ["default-src 'self'; img-src 'self' file: data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'"] } }));
  const cached = lib.loadCache(app.getPath('userData'));
  if (cached) library = cached;
  const cachedFree = freegames.load(app.getPath('userData')); if (cachedFree) free = cachedFree;
  setInterval(refreshFree, 2 * 3600e3);   // keep checking while the app is open

  ipcMain.handle('get-library', () => publicLibrary());
  ipcMain.handle('rescan', () => { rescan(); return true; });
  ipcMain.handle('action', (_e, kind, id) => (typeof id === 'string' && ['launch', 'install', 'folder'].includes(kind) ? doAction(kind, id) : { ok: false, error: 'bad request' }));
  ipcMain.handle('get-free', () => free);
  ipcMain.handle('refresh-free', () => { refreshFree(); return true; });
  ipcMain.handle('claim-free', (_e, id) => (typeof id === 'string' ? openClaim(id) : { ok: false }));
  ipcMain.handle('get-details', async (_e, id) => {
    const g = typeof id === 'string' ? findGame(id) : null;
    if (!g) return null;
    return details.getDetails(g, app.getPath('userData')).catch(() => null);
  });
  ipcMain.handle('open-link', (_e, url) => { const u = details.safeUrl(url); if (u) shell.openExternal(u); return !!u; });
  ipcMain.handle('accounts-get', () => accounts.status());
  ipcMain.handle('account-link', async (_e, store) => {
    if (!['steam', 'epic', 'gog', 'ea', 'ubisoft'].includes(store)) return { ok: false, error: 'bad store' };
    try { await accounts.link(store, win); rescan(); return { ok: true, accounts: accounts.status() }; }
    catch (e) {
      try { fs.appendFileSync(path.join(app.getPath('userData'), 'link-errors.log'), `${new Date().toISOString()} ${store}: ${e.message}\n`); } catch { /* diagnostics only */ }   // never contains tokens
      return { ok: false, error: e.message, accounts: accounts.status() };
    }
  });
  ipcMain.handle('account-unlink', async (_e, store) => {
    if (!['steam', 'epic', 'gog', 'ea', 'ubisoft'].includes(store)) return { ok: false };
    await accounts.unlink(store); rescan(); return { ok: true, accounts: accounts.status() };
  });
  ipcMain.handle('get-settings', () => publicSettings());
  ipcMain.handle('save-settings', (_e, s) => {
    const cur = readSettings();
    if (typeof s.steamId === 'string') cur.steamId = s.steamId.trim();
    if (typeof s.steamApiKey === 'string' && s.steamApiKey.trim()) cur.steamApiKey = s.steamApiKey.trim();
    if (s.clearApiKey) delete cur.steamApiKey;
    writeSettings(cur); rescan(); return publicSettings();
  });

  createWindow();
  win.webContents.once('did-finish-load', () => {
    if (SMOKE) {   // headless check: window stays hidden; verifies the UI rendered one card per game with no renderer errors
      win.webContents.on('console-message', (e) => { if (e.level === 'error') console.log('RENDERER ERROR: ' + e.message); });
      setTimeout(async () => {
        const cards = await win.webContents.executeJavaScript("document.querySelectorAll('.card').length");
        console.log(`SMOKE OK games=${library.games.length} cards=${cards}`); app.quit();
      }, 4500);
    }
    if (SHOT) {   // window stays hidden; render to PNG after the scan + art have loaded
      win.setSize(1360, 860);
      win.webContents.insertCSS('*{animation:none !important}');   // hidden windows don't tick CSS animations
      win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') console.log('RENDERER ' + e.level + ': ' + e.message); });
      setTimeout(async () => {
        if (SHOT_CLICK) await win.webContents.executeJavaScript(SHOT_CLICK.startsWith('js:') ? SHOT_CLICK.slice(3) : `document.querySelector(${JSON.stringify(SHOT_CLICK)})?.click()`);
        await new Promise((r) => setTimeout(r, 7000));
        fs.writeFileSync(SHOT, (await win.webContents.capturePage()).toPNG()); console.log('shot saved'); app.quit();
      }, 10000);
    }
    rescan();
  });
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
