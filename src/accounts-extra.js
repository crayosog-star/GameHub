'use strict';
// EA and Ubisoft account linking (best effort — neither publishes a library API for third parties).
//  - EA: standard web sign-in at accounts.ea.com, then the same entitlement endpoints the EA/Origin web client uses.
//  - Ubisoft: sign in on club.ubisoft.com and read the JSON the Club "Games" page itself loads (via DevTools protocol).
// Passwords are typed only into the stores' own pages. Diagnostics (status codes, field names — never tokens) go to *-diag.json.
const { BrowserWindow, session } = require('electron');

module.exports = ({ readJson, writeJson, loginWindow }) => {
  const diag = (name, obj) => { try { writeJson(name, { at: new Date().toISOString(), ...obj }); } catch { /* diagnostics only */ } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const mapPool = (items, n, fn) => { let i = 0; return Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); })); };

  // ====================== EA ======================
  const EA_AUTH = 'https://accounts.ea.com/connect/auth?client_id=ORIGIN_JS_SDK&response_type=token&redirect_uri=nucleus:rest&display=junoWeb/login&locale=en_US';
  const tokFromUrl = (u) => { const m = /access_token=([^&#]+)/.exec(u || ''); return m ? decodeURIComponent(m[1]) : null; };
  async function tokFromBody(w) {
    try { const j = JSON.parse(await w.webContents.executeJavaScript('document.body && document.body.innerText')); return j.access_token || null; } catch { return null; }
  }

  // sanitised navigation trace (hosts/paths + a few flags; never tokens or codes) so a failed sign-in can be diagnosed
  const traceUrl = (u) => { try { const x = new URL(u); return x.protocol + '//' + x.host + x.pathname + (/access_token|code=/.test(u) ? ' [has token/code]' : '') + (/error=([a-z_]+)/.exec(u) ? ' error=' + /error=([a-z_]+)/.exec(u)[1] : ''); } catch { return String(u).slice(0, 60); } };

  async function eaLink(parent) {
    const trace = []; let busy = false, lastSilent = 0;
    let token;
    try {
      token = await loginWindow(parent, { url: EA_AUTH, partition: 'persist:ea', title: 'Sign in to EA',
        setup: (w) => { for (const ev of ['did-navigate', 'will-redirect', 'did-navigate-in-page']) w.webContents.on(ev, (_e, u) => trace.push(ev + ' ' + traceUrl(u))); },
        onUrl: async (u, w) => tokFromUrl(u) || (/accounts\.ea\.com/.test(u) ? tokFromBody(w) : null),
        // fallback: once you've signed in, the saved session cookies let a silent request return the token even if the redirect wasn't seen
        poll: async () => { if (busy || Date.now() - lastSilent < 6000) return null; busy = true; try { const t = await eaSilentToken(); lastSilent = Date.now(); trace.push('silent token: ' + (t ? 'yes' : 'no')); return t; } finally { busy = false; } },
        timeoutMs: 8 * 60 * 1000 });
    } catch (e) { diag('ea-diag.json', { linkError: e.message, trace: trace.slice(-30) }); throw e; }
    const r = await eaFetchOwned(token);
    writeJson('ea-owned.json', { games: r.games, at: Date.now() });
    return { count: r.games.length };
  }

  async function eaSilentToken() {
    const w = new BrowserWindow({ show: false, webPreferences: { partition: 'persist:ea', sandbox: true } });
    try {
      return await new Promise((resolve) => {
        let done = false; const fin = (t) => { if (!done) { done = true; resolve(t); } };
        const chk = (_e, u) => { const t = tokFromUrl(u); if (t) fin(t); };
        w.webContents.on('will-redirect', chk); w.webContents.on('will-navigate', chk); w.webContents.on('did-navigate', chk);
        w.webContents.on('did-finish-load', async () => { const t = await tokFromBody(w); if (t) fin(t); });
        w.loadURL(EA_AUTH + '&prompt=none').catch(() => {});
        setTimeout(() => fin(null), 15000);
      });
    } finally { if (!w.isDestroyed()) w.destroy(); }
  }

  async function eaFetchOwned(token) {
    const d = { steps: {} };
    const H = { Authorization: 'Bearer ' + token, 'User-Agent': 'GameHub' };
    try {
      const pr = await fetch('https://gateway.ea.com/proxy/identity/pids/me', { headers: H }); d.steps.pids = pr.status;
      const pid = (await pr.json()).pid.pidId;
      const er = await fetch(`https://api1.origin.com/ecommerce2/consolidatedentitlements/${pid}?machine_hash=1`,
        { headers: { ...H, 'X-Origin-UID': String(pid), Accept: 'application/vnd.origin.v3+json; x-cache/force-write' } });
      d.steps.entitlements = er.status;
      const ej = await er.json(); const ents = ej.entitlements || [];
      d.entitlementCount = ents.length; d.sampleKeys = ents[0] ? Object.keys(ents[0]) : [];
      d.offerTypes = [...new Set(ents.map((e) => e.offerType || e.entitlementType || ''))].slice(0, 10);
      let base = ents.filter((e) => /basegame/i.test(e.offerType || '') || /^basegame/i.test(e.entitlementTag || ''));
      if (!base.length) base = ents.filter((e) => e.offerId && (e.status || 'ACTIVE') === 'ACTIVE' && !/extra|dlc|addon|subscription/i.test(`${e.offerType} ${e.entitlementType}`));
      const cat = readJson('ea-catalog.json', {}); const todo = [...new Set(base.map((e) => e.offerId))].filter((id) => !cat[id]);
      await mapPool(todo, 6, async (id) => {
        try {
          const r = await fetch(`https://api2.origin.com/ecommerce2/public/supercat/${encodeURIComponent(id)}/en_US`, { headers: { 'User-Agent': 'GameHub' } });
          if (!r.ok) return; const j = await r.json(); const i18n = j.i18n || {};
          const art = i18n.packArtLarge || i18n.packArtMedium || i18n.packArtSmall;
          cat[id] = { name: i18n.displayName || j.offerName || '', art: art ? (/^https?:/.test(art) ? art : (j.imageServer || '') + art) : null, type: j.offerType || '' };
        } catch { /* leave for next time */ }
      });
      writeJson('ea-catalog.json', cat);
      d.catalogResolved = Object.keys(cat).length;
      const games = [...new Set(base.map((e) => e.offerId))].map((id) => ({ offerId: id, name: (cat[id] || {}).name, art: (cat[id] || {}).art }))
        .filter((g) => g.name && !/^(ea play|ea sports.*pass)/i.test(g.name));
      d.games = games.length; diag('ea-diag.json', d);
      return { games };
    } catch (e) { d.error = e.message; diag('ea-diag.json', d); throw new Error('EA library lookup failed: ' + e.message); }
  }

  async function eaRefresh() {
    if (!readJson('ea-owned.json', null)) return null;
    const token = await eaSilentToken();
    if (!token) return { expired: true, games: [] };
    const r = await eaFetchOwned(token); writeJson('ea-owned.json', { games: r.games, at: Date.now() });
    return r;
  }

  // ====================== Ubisoft ======================
  const UBI_URL = 'https://club.ubisoft.com/en-US/games';

  // Find the largest array of "named things" inside any JSON value (the games list, whatever the API calls it).
  function findGames(v, best = { list: [] }, depth = 0) {
    if (depth > 6 || !v || typeof v !== 'object') return best;
    if (Array.isArray(v)) {
      const named = v.filter((x) => x && typeof x === 'object' && typeof (x.name || x.title || x.gameName) === 'string');
      if (named.length >= 1 && named.length >= v.length * 0.7 && named.length > best.list.length) best.list = named;
      v.slice(0, 400).forEach((x) => findGames(x, best, depth + 1));
    } else Object.values(v).forEach((x) => findGames(x, best, depth + 1));
    return best;
  }
  const FOOTER = /^(privacy|terms|notice|refund|cookie|legal|help|support|contact|accessibility|sitemap|about|careers|news)\b/i;
  const toGame = (x) => ({ id: String(x.spaceId || x.appId || x.uplayId || x.productId || x.id || x.name || x.title), uplayId: /^\d+$/.test(String(x.uplayId || x.appId || '')) ? String(x.uplayId || x.appId) : null,
    name: x.name || x.title || x.gameName, art: x.boxArt || x.boxart || x.thumbImage || x.imageUrl || x.image || x.coverUrl || null });

  // Records JSON responses of the Ubisoft pages (via DevTools protocol) so the games list can be read from what the page loads itself.
  function collector(w) {
    const dbg = w.webContents.debugger; const wanted = new Map(); const seen = []; const lists = [];
    try { dbg.attach('1.3'); } catch { return { seen, best: () => [], stop() {} }; }
    dbg.sendCommand('Network.enable').catch(() => {});
    dbg.on('message', async (_e, method, p) => {
      // only the account/API hosts: the CMS (cms-cache.ubisoft.com) serves footer/navigation links that look like "games"
      if (method === 'Network.responseReceived' && /json/i.test(p.response.mimeType || '') && /^https:\/\/(public-ubiservices\.ubi\.com|[a-z0-9-]*club[a-z0-9-]*\.ubisoft\.com|[a-z0-9-]*(?:api|games|library|store)[a-z0-9-]*\.ubisoft\.com)\//i.test(p.response.url) && !/sessions|token|auth|login|ticket/i.test(p.response.url)) wanted.set(p.requestId, p.response.url);
      if (method === 'Network.loadingFinished' && wanted.has(p.requestId)) {
        const url = wanted.get(p.requestId); wanted.delete(p.requestId);
        try {
          const b = await dbg.sendCommand('Network.getResponseBody', { requestId: p.requestId });
          const j = JSON.parse(b.body); const g = findGames(j).list;
          seen.push({ path: url.replace(/\?.*$/, '').replace(/[0-9a-f-]{30,}/g, '<id>'), games: g.length, keys: Array.isArray(j) ? ['<array>'] : Object.keys(j).slice(0, 8), sample: g[0] ? Object.keys(g[0]).slice(0, 14) : [] });
          if (g.length) lists.push(g);
        } catch { /* not readable */ }
      }
    });
    return { seen, best: () => (lists.sort((a, b) => b.length - a.length)[0] || []).map(toGame).filter((g) => g.name && !FOOTER.test(g.name)), stop() { try { dbg.detach(); } catch { /* already */ } } };
  }

  async function ubiLink(parent) {
    // Until the real games endpoint is confirmed, the window stays open and YOU close it once your games are visible on the page;
    // whatever games list the page loaded is then read. (Auto-detect was grabbing the site's footer links.)
    let col; const trace = [];
    const games = await loginWindow(parent, { url: UBI_URL, partition: 'persist:ubisoft', title: 'Sign in to Ubisoft — close this window when your games are showing',
      setup: (w) => { col = collector(w); for (const ev of ['did-navigate', 'will-redirect']) w.webContents.on(ev, (_e, u) => trace.push(ev + ' ' + traceUrl(u))); },
      onUrl: async () => null, onClose: () => { const g = col.best(); diag('ubisoft-diag.json', { seen: col.seen, trace: trace.slice(-30), games: g.length }); return g.length ? g : null; }, timeoutMs: 15 * 60 * 1000 });
    col.stop();
    writeJson('ubisoft-owned.json', { games, at: Date.now() });
    return { count: games.length };
  }

  async function ubiRefresh() {
    const cached = readJson('ubisoft-owned.json', null); if (!cached) return null;
    const w = new BrowserWindow({ show: false, webPreferences: { partition: 'persist:ubisoft', sandbox: true, backgroundThrottling: false } });
    const col = collector(w);
    try {
      w.loadURL(UBI_URL).catch(() => {});
      for (let i = 0; i < 20 && !col.best().length; i++) await sleep(1500);
      const games = col.best(); diag('ubisoft-diag.json', { seen: col.seen, games: games.length });
      if (!games.length) return { ...cached, stale: true, expired: !/club\.ubisoft\.com/.test(w.webContents.getURL()) };
      writeJson('ubisoft-owned.json', { games, at: Date.now() }); return { games };
    } finally { col.stop(); if (!w.isDestroyed()) w.destroy(); }
  }

  async function unlink(store) {
    for (const f of store === 'ea' ? ['ea-owned.json', 'ea-catalog.json', 'ea-diag.json'] : ['ubisoft-owned.json', 'ubisoft-diag.json']) { try { require('fs').rmSync(require('path').join(require('electron').app.getPath('userData'), f), { force: true }); } catch { /* ignore */ } }
    await session.fromPartition('persist:' + store).clearStorageData();
  }
  const status = () => { const e = readJson('ea-owned.json', null), u = readJson('ubisoft-owned.json', null); return { ea: e ? { linked: true, detail: `${e.games.length} games` } : { linked: false }, ubisoft: u ? { linked: true, detail: `${u.games.length} games` } : { linked: false } }; };

  return { eaLink, eaRefresh, ubiLink, ubiRefresh, unlink, status, findGames };
};
