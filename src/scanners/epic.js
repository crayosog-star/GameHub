'use strict';
const fs = require('fs');
const path = require('path');

const MANIFESTS = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
const CATCACHE = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Catalog', 'catcache.bin');

// The Epic launcher caches catalog metadata (incl. box art URLs) as base64 JSON; used for artwork only.
function loadArt(file = CATCACHE) {
  const map = new Map();   // "namespace:catalogItemId" -> { tall, wide }
  try {
    const items = JSON.parse(Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64').toString('utf8'));
    for (const it of items) {
      const imgs = it.keyImages || [];
      const pick = (...types) => { for (const t of types) { const f = imgs.find((k) => k.type === t); if (f) return f.url; } return null; };
      map.set(it.namespace + ':' + it.id, { desc: it.description || it.longDescription || '', tall: pick('DieselGameBoxTall', 'OfferImageTall'), wide: pick('DieselGameBox', 'OfferImageWide', 'Thumbnail') });
    }
  } catch { /* no cache */ }
  return map;
}

function scan(opts = {}) {
  const dir = opts.manifests || MANIFESTS;
  const art = loadArt(opts.catcache);
  const games = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.item')); } catch { return { games, info: 'Epic Games Launcher not found' }; }
  for (const f of files) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (!m.DisplayName || !m.InstallLocation) continue;
      const cats = (m.AppCategories || []).map(String);
      if (m.bIsIncompleteInstall) continue;
      if (cats.length && !cats.includes('games') && !cats.includes('applications')) continue;
      if (cats.includes('addons') || cats.includes('plugins') || cats.includes('digitalextras')) continue;
      if (m.bIsApplication === false && !m.LaunchExecutable) continue;
      const key = m.CatalogNamespace + ':' + m.CatalogItemId;
      const a = art.get(key) || {};
      games.push({
        id: 'epic:' + m.AppName, store: 'epic', storeId: m.AppName, name: m.DisplayName, installed: fs.existsSync(m.InstallLocation),
        installDir: m.InstallLocation, exe: m.LaunchExecutable ? path.join(m.InstallLocation, m.LaunchExecutable) : null,
        sizeBytes: Number(m.InstallSize || 0), lastPlayed: null, desc: a.desc || '', art: a.tall || null, artWide: a.wide || null,
        launchUri: `com.epicgames.launcher://apps/${encodeURIComponent(m.CatalogNamespace)}%3A${encodeURIComponent(m.CatalogItemId)}%3A${encodeURIComponent(m.AppName)}?action=launch&silent=true`,
        installUri: `com.epicgames.launcher://apps/${encodeURIComponent(m.CatalogNamespace)}%3A${encodeURIComponent(m.CatalogItemId)}%3A${encodeURIComponent(m.AppName)}?action=install`,
      });
    } catch { /* skip */ }
  }
  return { games, info: `${games.length} installed` + '; Epic does not expose your owned-but-not-installed list locally' };
}

module.exports = { scan, loadArt };
