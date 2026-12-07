'use strict';
const STORES = { steam: { label: 'Steam', color: 'var(--steam)' }, epic: { label: 'Epic', color: 'var(--epic)' }, gog: { label: 'GOG', color: 'var(--gog)' }, xbox: { label: 'Xbox', color: 'var(--xbox)' },
  ea: { label: 'EA', color: 'var(--ea)' }, ubisoft: { label: 'Ubisoft', color: 'var(--ubisoft)' } };
const $ = (s) => document.querySelector(s);
const state = { games: [], status: {}, scannedAt: 0, scanning: false, search: '', sort: localStorage.sort || 'name', stores: new Set(Object.keys(STORES)), view: localStorage.view || 'all', selected: null };

// Small inline icon set (stroke icons; play/download get filled/stroked via CSS)
const I = {
  gift: '<svg viewBox="0 0 24 24"><rect x="3.5" y="8.5" width="17" height="4" rx="1"/><path d="M5 12.5V20h14v-7.5M12 8.5V20M12 8.5C10 8.5 8 8 8 6.2 8 4.9 9 4 10.2 4 11.6 4 12 6 12 8.5zM12 8.5c2 0 4-.5 4-2.3C16 4.9 15 4 13.8 4 12.4 4 12 6 12 8.5z"/></svg>',
  grid: '<svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/></svg>',
  check: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.5"/></svg>',
  cloud: '<svg viewBox="0 0 24 24"><path d="M7 18a4.5 4.5 0 01-.6-8.96A6 6 0 0118 10.5 3.75 3.75 0 0117.25 18z"/><path d="M12 11v6m0 0l-2.5-2.5M12 17l2.5-2.5"/></svg>',
  rescan: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
  acct: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.7"/><path d="M4.5 20a7.5 7.5 0 0115 0"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12.5-7.5z"/></svg>',
  dl: '<svg viewBox="0 0 24 24"><path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 20h14"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3.5 7.5a2 2 0 012-2h4l2 2.5h7a2 2 0 012 2v8a2 2 0 01-2 2h-13a2 2 0 01-2-2z"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};
$('#icRescan').innerHTML = I.rescan; $('#icAcct').innerHTML = I.acct; $('#icSearch').innerHTML = I.search;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fileUrl = (p) => 'file:///' + p.replace(/\\/g, '/').split('/').map((x, i) => (i === 0 ? x : encodeURIComponent(x))).join('/');
function hue(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
const grad = (g) => { const h = hue(g.name); return `--c1:hsl(${h} 42% 28%);--c2:hsl(${(h + 55) % 360} 48% 14%)`; };
const fmtSize = (b) => (!b ? '' : b >= 2 ** 30 ? (b / 2 ** 30).toFixed(1) + ' GB' : Math.round(b / 2 ** 20) + ' MB');
const fmtDate = (t) => (t ? new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
function ago(t) {
  if (!t) return ''; const d = (Date.now() - t) / 864e5;
  if (d < 1) return 'Today'; if (d < 2) return 'Yesterday'; if (d < 30) return Math.floor(d) + ' days ago'; if (d < 365) return Math.floor(d / 30) + ' mo ago'; return Math.floor(d / 365) + ' y ago';
}

// Art candidates in priority order; <img> walks the list on error, then falls back to the letter placeholder.
function artSources(g, wide) {
  const local = (wide ? [g.localWide, g.localTall] : [g.localTall, g.localWide]).filter(Boolean).map(fileUrl);   // Steam's own cached art first
  const l = [...local, ...(wide ? [g.artWide, g.art] : [g.art, g.artWide])];
  if (g.artFile) l.push(fileUrl(g.artFile));
  return l.filter(Boolean);
}
function artHtml(g, wide) {
  const src = artSources(g, wide);
  if (!src.length) return `<span class="ph">${esc(g.name.trim().charAt(0).toUpperCase())}</span>`;
  const contain = g.store === 'xbox' && !g.art && !g.artWide;
  return `<img ${wide ? '' : 'loading="lazy"'} data-srcs='${esc(JSON.stringify(src))}' data-i="0" data-store="${g.store}" data-ph="${esc(g.name.trim().charAt(0).toUpperCase())}" src="${esc(src[0])}" class="${contain ? 'contain' : ''}" alt="">`;
}
document.addEventListener('error', (e) => {
  const img = e.target; if (!(img instanceof HTMLImageElement) || !img.dataset.srcs) return;
  const srcs = JSON.parse(img.dataset.srcs); const i = Number(img.dataset.i) + 1;
  if (i < srcs.length) { img.dataset.i = i; img.src = srcs[i]; if (img.dataset.store === 'xbox' && srcs[i].startsWith('file:')) img.className = 'contain'; }
  else { const ph = document.createElement('span'); ph.className = 'ph'; ph.textContent = img.dataset.ph || '?'; img.replaceWith(ph); }
}, true);

const inView = (g) => state.view === 'all' || (state.view === 'installed' ? g.installed : !g.installed);
function visible() {
  const q = state.search.trim().toLowerCase();
  const l = state.games.filter((g) => state.stores.has(g.store) && inView(g) && (!q || g.name.toLowerCase().includes(q)));
  const by = { name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    recent: (a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || by.name(a, b), size: (a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0) || by.name(a, b) };
  return l.sort(by[state.sort]);
}

function renderSide() {
  const total = state.games.length, inst = state.games.filter((g) => g.installed).length;
  const freeNow = (state.free.items || []).filter((i) => i.status === 'free' && !i.owned).length;
  $('#views').innerHTML = [['all', 'grid', 'All games', total], ['installed', 'check', 'Installed', inst], ['notinstalled', 'cloud', 'Not installed', total - inst], ['free', 'gift', 'Free games', freeNow]]
    .map(([k, ic, t, n]) => `<div class="nav ${state.view === k ? 'on' : ''} ${k === 'free' && n ? 'hot' : ''}" data-view="${k}"><span class="ic">${I[ic]}</span>${t}<span class="n">${n || ''}</span></div>`).join('');
  const counts = {}; state.games.forEach((g) => { counts[g.store] = (counts[g.store] || 0) + 1; });
  $('#stores').innerHTML = Object.entries(STORES).map(([k, s]) =>
    `<div class="nav ${state.stores.has(k) ? '' : 'off'}" data-store="${k}" title="Click to show / hide"><i class="dot" style="background:${s.color};color:${s.color}"></i>${s.label}<span class="n">${counts[k] || 0}</span></div>`).join('');
}

function cardHtml(g) {
  const sub = g.installed ? (fmtSize(g.sizeBytes) || 'Installed') : g.partial ? 'Downloading / paused' : 'Not installed';
  return `<div class="card ${g.installed ? '' : 'off'} ${state.selected === g.id ? 'sel' : ''}" data-id="${esc(g.id)}" tabindex="0" title="${esc(g.name)}">
    <div class="art" style="${grad(g)}">${artHtml(g, false)}
      <span class="badge ${g.store}"><i></i><span>${STORES[g.store].label}</span></span><span class="state"></span>
      <div class="hover"><button class="go ${g.installed ? '' : 'dl'}" data-act="${g.installed ? 'launch' : 'install'}" data-id="${esc(g.id)}"><span class="ic">${g.installed ? I.play : I.dl}</span>${g.installed ? 'Play' : 'Install'}</button></div></div>
    <div class="meta"><div class="name">${esc(g.name)}</div><div class="sub">${sub}</div></div></div>`;
}

// ---------- Free games page ----------
const FREE_STORES = { epic: { label: 'Epic', color: 'var(--epic)' }, steam: { label: 'Steam', color: 'var(--steam)' }, gog: { label: 'GOG', color: 'var(--gog)' }, itch: { label: 'itch.io', color: '#ff6b81' },
  indiegala: { label: 'IndieGala', color: '#ffb35c' }, ubisoft: { label: 'Ubisoft', color: 'var(--ubisoft)' }, ea: { label: 'EA', color: 'var(--ea)' }, xbox: { label: 'Xbox', color: 'var(--xbox)' }, prime: { label: 'Prime Gaming', color: '#3dd6ff' }, gamerpower: { label: 'GamerPower', color: '#9aa3bd' } };
state.free = { items: [], errors: {}, fetchedAt: 0 }; state.freeBusy = false;
const fmtWhen = (t) => new Date(t).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function left(t) {
  const ms = t - Date.now(); if (ms <= 0) return 'ended';
  const h = ms / 36e5; if (h < 1) return Math.max(1, Math.round(ms / 6e4)) + ' min left'; if (h < 48) return Math.round(h) + ' hours left'; return Math.floor(h / 24) + ' days left';
}
function freeCard(i) {
  const art = [i.artWide, i.art].filter(Boolean);
  const when = i.status === 'upcoming' ? `Starts ${i.startsAt ? fmtWhen(i.startsAt) : 'soon'}` : (i.endsAt ? `Free until ${fmtWhen(i.endsAt)}` : (i.endsText ? `Offer ends ${esc(i.endsText)}` : 'Free for a limited time'));
  const urgent = i.status === 'free' && i.endsAt && i.endsAt - Date.now() < 48 * 36e5;
  const img = art.length ? `<img data-srcs='${esc(JSON.stringify(art))}' data-i="0" data-ph="${esc(i.title.charAt(0))}" src="${esc(art[0])}" alt="">` : `<span class="ph">${esc(i.title.charAt(0))}</span>`;
  return `<div class="fcard ${i.owned ? 'owned' : ''}"><div class="fart" style="${grad({ name: i.title })}">${img}
      <span class="badge" style="color:${FREE_STORES[i.store]?.color || '#c7cdff'}"><i></i><span>${esc(FREE_STORES[i.store]?.label || i.platformLabel || 'PC')}</span></span>${i.status === 'free' ? '<span class="freetag">FREE</span>' : '<span class="freetag soon">SOON</span>'}</div>
    <div class="finfo"><h4>${esc(i.mystery ? 'Mystery game' : i.title)}</h4>
      <div class="fwhen ${urgent ? 'urgent' : ''}">${when}${i.status === 'free' && i.endsAt ? ` · <b>${left(i.endsAt)}</b>` : ''}</div>
      ${i.originalPrice ? `<div class="fprice"><s>${esc(i.originalPrice)}</s> <b>Free</b></div>` : ''}
      <div class="factions">${i.owned ? `<span class="pill ok"><i></i>${i.installed ? 'In your library · installed' : 'In your library'}</span>`
        : i.status === 'free' ? `<button class="btn primary sm" data-fclaim="${esc(i.id)}"><span class="ic">${I.gift}</span>Claim</button>` : '<span class="muted small">You\'ll get a notification when it\'s live</span>'}
        <button class="btn sm" data-flink="${esc(i.id)}">Store page ↗</button></div></div></div>`;
}
function renderFree() {
  const f = state.free, items = f.items || [];
  // claimable first (soonest to expire first), then what's coming, then games you already own tucked away at the bottom
  const claimable = items.filter((i) => i.status === 'free' && !i.owned).sort((a, b) => (a.endsAt || 9e15) - (b.endsAt || 9e15));
  const soon = items.filter((i) => i.status === 'upcoming' && !i.owned);
  const have = items.filter((i) => i.owned);
  const errs = Object.entries(f.errors || {}).map(([k, v]) => `${FREE_STORES[k]?.label || k}: ${v}`);
  $('#free').innerHTML = `<div class="fhead"><div><h3 style="margin:0">Free games</h3><div class="muted small">${f.fetchedAt ? 'Checked ' + new Date(f.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Checking…'} · Epic, Steam, GOG, itch.io, IndieGala and more · you get a notification when a new one appears${errs.length ? ` · <span style="color:#f0a35c">${esc(errs.join('; '))}</span>` : ''}</div></div>
      <button class="side-btn" id="freeRefresh" style="width:auto">${state.freeBusy ? '<span class="spin">⟳</span> Checking…' : '⟳ Check now'}</button></div>
    <div class="fsec">${claimable.length ? `${claimable.length} free game${claimable.length === 1 ? '' : 's'} you can claim right now` : 'Nothing new to claim right now'}</div>
    <div class="fgrid">${claimable.length ? claimable.map(freeCard).join('') : '<div class="muted">You already have everything that is free at the moment.</div>'}</div>
    ${soon.length ? `<div class="fsec">Coming up</div><div class="fgrid">${soon.map(freeCard).join('')}</div>` : ''}
    ${have.length ? `<details class="fhave"><summary class="fsec">Already in your library (${have.length})</summary><div class="fgrid">${have.map(freeCard).join('')}</div></details>` : ''}
    <p class="muted small" style="margin-top:22px">Claiming opens the store page in a GameHub window so you click “Get” yourself; GameHub never claims anything on its own. Giveaways outside Epic/Steam/GOG come from GamerPower.com and may need you to sign in to that store.</p>`;
}

function renderGrid() {
  const isFree = state.view === 'free';
  $('#free').hidden = !isFree; $('#grid').hidden = isFree; $('#gridTitle').hidden = isFree;
  if (isFree) { $('#recentWrap').hidden = true; $('#count').textContent = ''; renderFree(); return; }
  const list = visible();
  const titles = { all: 'All games', installed: 'Installed', notinstalled: 'Not installed' };
  $('#gridTitle').textContent = state.search ? `Results for “${state.search}”` : titles[state.view];
  $('#count').textContent = `${list.length} game${list.length === 1 ? '' : 's'}`;
  // "Recently played" strip: installed games with a play date, only on the unfiltered All / Installed views
  const recent = (!state.search && state.view !== 'notinstalled') ? state.games.filter((g) => g.installed && g.lastPlayed && state.stores.has(g.store)).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 4) : [];
  $('#recentWrap').hidden = !recent.length;
  $('#recent').innerHTML = recent.map((g) => `<div class="wide" data-id="${esc(g.id)}" style="${grad(g)}" title="${esc(g.name)}">${artHtml(g, true)}<div class="shade"></div>
    <div class="cap"><b>${esc(g.name)}</b><span>${ago(g.lastPlayed)}</span></div></div>`).join('');
  $('#grid').innerHTML = list.length ? list.map(cardHtml).join('') :
    `<div id="empty"><img src="logo.svg" alt=""><div>${state.games.length ? 'No games match your filters.' : state.scanning ? 'Scanning your libraries…' : 'No games found yet.'}</div></div>`;
}

// "About" section: description, genres, developer/release and recent updates, loaded on demand and cached for the session.
state.details = {};
function aboutHtml(g) {
  const d = state.details[g.id];
  if (d === undefined) {
    state.details[g.id] = 'loading';
    hub.getDetails(g.id).then((r) => { state.details[g.id] = r || { none: true }; if (state.selected === g.id && $('#about')) $('#about').innerHTML = aboutHtml(g); });
    return '<div class="skel"></div><div class="skel s2"></div>';
  }
  if (d === 'loading') return '<div class="skel"></div><div class="skel s2"></div>';
  if (d.none || (!d.description && !(d.updates || []).length)) return '<p class="muted small">No description available for this game.</p>';
  const meta = [d.developer, d.released && 'Released ' + d.released].filter(Boolean).join(' · ');
  return `${d.description ? `<p class="desc">${esc(d.description)}</p>` : ''}
    ${(d.genres || []).length ? `<div class="tags">${d.genres.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
    ${meta ? `<div class="muted small meta2">${esc(meta)}</div>` : ''}
    ${d.lastUpdatedLocal ? `<div class="muted small meta2">Last patched on this PC: ${fmtDate(d.lastUpdatedLocal)}</div>` : ''}
    ${(d.updates || []).length ? `<h4>${esc(d.updatesLabel || 'Recent updates')}</h4><div class="upds">${d.updates.map((u) => `
      <div class="upd" ${u.url ? `data-link="${esc(u.url)}" title="Open in browser"` : ''}><div class="uh"><b>${esc(u.title)}</b><span>${u.date ? ago(u.date) : ''}</span></div><div class="us">${esc(u.summary)}</div></div>`).join('')}</div>` : ''}
    ${d.storeUrl ? `<a class="storelink" data-link="${esc(d.storeUrl)}">View store page ↗</a>` : ''}`;
}

function renderDetail() {
  const g = state.games.find((x) => x.id === state.selected);
  const d = $('#detail'), sc = $('#scrim');
  if (!g) { d.hidden = true; sc.hidden = true; return; }
  const was = !d.hidden; d.hidden = false; sc.hidden = false;
  if (was) d.style.animation = 'none';
  const stats = [['Size', fmtSize(g.sizeBytes) || '—'], ['Playtime', g.playtimeMin ? (g.playtimeMin / 60).toFixed(1) + ' h' : '—'], ['Last played', g.lastPlayed ? fmtDate(g.lastPlayed) : '—'], ['Store ID', g.storeId.length > 14 ? g.storeId.slice(0, 12) + '…' : g.storeId]];
  const loc = g.visibleDir || g.installDir;
  d.innerHTML = `<div class="hero" style="${grad(g)}">${artHtml(g, true)}<button class="close" data-act="close" title="Close (Esc)"><span class="ic">${I.x}</span></button></div>
    <div class="body"><h2>${esc(g.name)}</h2>
    <span class="pill ${g.store}" style="color:${STORES[g.store].color}"><i></i>${STORES[g.store].label}</span><span class="pill ${g.installed ? 'ok' : 'no'}"><i></i>${g.installed ? 'Installed' : g.partial ? 'Partly downloaded' : 'Not installed'}</span>
    <div id="about" class="about">${aboutHtml(g)}</div>
    <div class="stats">${stats.map(([k, v]) => `<div class="stat"><small>${k}</small><b>${esc(v)}</b></div>`).join('')}</div>
    ${g.installed && loc ? `<div class="path">${esc(loc)}</div>` : ''}
    <div class="actions">
      ${g.installed ? `<button class="btn primary" data-act="launch" data-id="${esc(g.id)}"><span class="ic">${I.play}</span>Play</button><button class="btn" data-act="folder" data-id="${esc(g.id)}"><span class="ic">${I.folder}</span>Open file location</button>`
        : `<button class="btn primary" data-act="install" data-id="${esc(g.id)}"><span class="ic">${I.dl}</span>Install</button>`}
    </div></div>`;
}

function renderStatus() {
  const bad = Object.entries(state.status).filter(([, v]) => /error|expired|failed/i.test(v)).map(([k, v]) => `${STORES[k]?.label || k}: ${v}`);
  $('#scanline').innerHTML = state.scanning ? '<span class="spin">⟳</span> Scanning…' : (bad.length ? `<span style="color:#f0a35c" title="${esc(bad.join('\n'))}">⚠ ${esc(bad[0].slice(0, 60))}</span>` : state.scannedAt ? 'Updated ' + new Date(state.scannedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
  $('#scanline').title = Object.entries(state.status).map(([k, v]) => `${STORES[k]?.label || k}: ${v}`).join('\n');
}
const renderAll = () => { renderSide(); renderGrid(); renderDetail(); renderStatus(); };

function toast(msg, err) { const t = $('#toast'); t.textContent = msg; t.className = err ? 'err' : ''; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3500); }

async function act(kind, id) {
  const g = state.games.find((x) => x.id === id); if (!g) return;
  const r = await hub.action(kind, id);
  if (!r.ok) toast(r.error || 'Action failed', true);
  else toast({ launch: 'Launching ', install: 'Opening installer for ', folder: 'Opening folder for ' }[kind] + g.name);
}

function setLibrary(lib) {
  Object.assign(state, { games: lib.games || [], status: lib.status || {}, scannedAt: lib.scannedAt || 0 });
  if (state.selected && !state.games.some((g) => g.id === state.selected)) state.selected = null;
  renderAll();
}

document.addEventListener('click', (e) => {
  const link = e.target.closest('[data-link]');
  if (link && !link.matches('button')) { hub.openLink(link.dataset.link); return; }
  const nav = e.target.closest('.nav');
  if (nav) {
    if (nav.dataset.store) { const k = nav.dataset.store; state.stores.has(k) ? state.stores.delete(k) : state.stores.add(k); }
    if (nav.dataset.view) { state.view = nav.dataset.view; localStorage.view = state.view; }
    return renderAll();
  }
  const btn = e.target.closest('[data-act]');
  if (btn) { if (btn.dataset.act === 'close') { state.selected = null; return renderAll(); } return act(btn.dataset.act, btn.dataset.id || state.selected); }
  if (e.target.id === 'scrim') { state.selected = null; return renderAll(); }
  const card = e.target.closest('.card, .wide');
  if (card) { state.selected = card.dataset.id; renderAll(); }
});
document.addEventListener('dblclick', (e) => { const c = e.target.closest('.card, .wide'); if (c) { const g = state.games.find((x) => x.id === c.dataset.id); if (g) act(g.installed ? 'launch' : 'install', g.id); } });
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#search').focus(); $('#search').select(); }
  else if (e.key === 'Escape') { if ($('#search') === document.activeElement && state.search) { $('#search').value = ''; state.search = ''; renderGrid(); } else if (!$('#settings').open) { state.selected = null; renderAll(); } }
  else if (e.key === 'Enter' && e.target.classList?.contains('card')) { state.selected = e.target.dataset.id; renderAll(); }
});
$('#search').addEventListener('input', (e) => { state.search = e.target.value; renderGrid(); });
$('#sort').value = state.sort;
$('#sort').addEventListener('change', (e) => { state.sort = e.target.value; localStorage.sort = state.sort; renderGrid(); });
$('#rescan').addEventListener('click', () => hub.rescan());

const dlg = $('#settings');
function renderAccounts(a) {
  $('#accounts').innerHTML = [['steam', 'Steam'], ['epic', 'Epic Games'], ['gog', 'GOG'], ['ea', 'EA'], ['ubisoft', 'Ubisoft']].map(([k, label]) => {
    const s = (a && a[k]) || {};
    return `<div class="acct"><span class="badge-dot" style="background:${s.linked ? 'var(--good)' : '#555'}"></span><b>${label}</b>
      <span class="muted small">${s.linked ? esc(s.detail || 'linked') : 'not linked'}</span>
      <button type="button" data-link="${k}" ${s.linked ? 'data-unlink="1"' : ''}>${s.linked ? 'Unlink' : 'Link account'}</button></div>`;
  }).join('');
}
$('#accounts').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-link]'); if (!b) return;
  b.disabled = true; const k = b.dataset.link;
  const r = b.dataset.unlink ? await hub.unlinkAccount(k) : await hub.linkAccount(k);
  if (r.accounts) renderAccounts(r.accounts);
  if (!r.ok && r.error && !/closed/i.test(r.error)) toast(r.error, true);
  else if (r.ok) toast(b.dataset.unlink ? 'Unlinked' : 'Linked — loading your library');
  b.disabled = false;
});
$('#settingsBtn').addEventListener('click', async () => {
  renderAccounts(await hub.getAccounts());
  const s = await hub.getSettings(); $('#steamId').value = s.steamId || ''; $('#apiKey').value = ''; $('#keyState').textContent = s.hasApiKey ? '(a key is saved)' : '(none saved)'; dlg.showModal();
});
$('#settingsCancel').addEventListener('click', () => dlg.close());
$('#clearKey').addEventListener('click', async () => { await hub.saveSettings({ clearApiKey: true }); $('#keyState').textContent = '(none saved)'; toast('Saved key removed'); });
$('#settingsForm').addEventListener('submit', async () => { await hub.saveSettings({ steamId: $('#steamId').value, steamApiKey: $('#apiKey').value }); toast('Saved — rescanning'); });

document.addEventListener('click', async (e) => {
  const c = e.target.closest('[data-fclaim]'); const l = e.target.closest('[data-flink]');
  if (c) { const r = await hub.claimFree(c.dataset.fclaim); if (!r.ok) toast(r.error || 'Could not open the store page', true); }
  else if (l) { const it = state.free.items.find((x) => x.id === l.dataset.flink); if (it) hub.openLink(it.url); }
  else if (e.target.closest('#freeRefresh')) hub.refreshFree();
});
hub.onFree((f) => { state.free = f; renderSide(); if (state.view === 'free') renderFree(); });
hub.onFreeState((v) => { state.freeBusy = v; if (state.view === 'free') renderFree(); });
hub.onOpenFree(() => { state.view = 'free'; localStorage.view = 'free'; renderAll(); });
hub.getFree().then((f) => { if (f) { state.free = f; renderAll(); } });
hub.onLibrary(setLibrary);
hub.onScanState((v) => { state.scanning = v; renderStatus(); if (!state.games.length) renderGrid(); });
hub.getLibrary().then(setLibrary);
