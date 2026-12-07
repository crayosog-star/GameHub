'use strict';
// Unit tests: parsers against fixtures, plus sanity checks against this PC's real launcher data.
const assert = require('assert');
const { parseVdf } = require('../src/scanners/vdf');
const steam = require('../src/scanners/steam');
const epic = require('../src/scanners/epic');
const gog = require('../src/scanners/gog');
const xbox = require('../src/scanners/xbox');
const lib = require('../src/library');
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok  ' + name); };

(async () => {
  await t('vdf: nested + escaped paths', () => {
    const v = parseVdf('"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"F:\\\\SteamLibrary"\n\t\t"apps"\n\t\t{\n\t\t\t"252490"\t\t"1"\n\t\t}\n\t}\n}');
    assert.strictEqual(v.libraryfolders['0'].path, 'F:\\SteamLibrary');
    assert.strictEqual(v.libraryfolders['0'].apps['252490'], '1');
  });
  await t('gog: registry output parses to games', async () => {
    const out = ['', 'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\GOG.com\\Games\\1207658924', '    gameName    REG_SZ    The Witcher 3',
      '    path    REG_SZ    C:\\nope\\W3', '    exe    REG_SZ    C:\\nope\\W3\\w3.exe', ''].join('\r\n');
    const r = await gog.scan({ regOutput: out });
    assert.strictEqual(r.games.length, 1); assert.strictEqual(r.games[0].name, 'The Witcher 3'); assert.strictEqual(r.games[0].storeId, '1207658924');
  });
  await t('ubisoft: registry installs -> games', async () => {
    const out = ['', 'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs\\5059', '    InstallDir    REG_SZ    C:\\Games\\Far Cry 6\\', ''].join('\r\n');
    const r = await require('../src/scanners/ubisoft').scan({ regOutput: out, exists: () => true });
    assert.strictEqual(r.games.length, 1); assert.strictEqual(r.games[0].name, 'Far Cry 6'); assert.strictEqual(r.games[0].storeId, '5059');
    assert.strictEqual(lib.actionFor(r.games[0], 'launch').uri, 'uplay://launch/5059/0');
  });
  await t('ea: registry + installerdata.xml', async () => {
    const fs = require('fs'), os = require('os'), p = require('path');
    const dir = fs.mkdtempSync(p.join(os.tmpdir(), 'ea-')); const g = p.join(dir, 'Battlefield 4'); fs.mkdirSync(p.join(g, '__Installer'), { recursive: true });
    fs.writeFileSync(p.join(g, '__Installer', 'installerdata.xml'), '<game><gameTitles><gameTitle locale="en_US">Battlefield 4&amp;Co</gameTitle></gameTitles><contentIDs><contentID>1015815</contentID></contentIDs></game>');
    fs.writeFileSync(p.join(g, 'bf4.exe'), 'x');
    const r = await require('../src/scanners/ea').scan({ regOutput: '', roots: [dir] });
    assert.strictEqual(r.games.length, 1); assert.strictEqual(r.games[0].name, 'Battlefield 4&Co'); assert.ok(r.games[0].launchUri.includes('1015815')); assert.ok(r.games[0].exe.endsWith('bf4.exe'));
    const reg = ['', 'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\EA Games\\Mass Effect', '    Install Dir    REG_SZ    ' + g, ''].join('\r\n');
    assert.strictEqual((await require('../src/scanners/ea').scan({ regOutput: reg, roots: [] })).games.length, 1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await t('xbox: MicrosoftGame.Config name/exe', async () => {
    const cfg = '<Game><ExecutableList><Executable Name="G.exe" /></ExecutableList><ShellVisuals DefaultDisplayName="My &amp; Game" StoreLogo="x.png" /></Game>';
    const r = await xbox.scan({ rows: [{ name: 'Pkg.Name', family: 'Pkg.Name_abc', location: 'C:\\x', appId: 'App', cfg }] });
    assert.strictEqual(r.games[0].name, 'My & Game'); assert.strictEqual(r.games[0].aumid, 'Pkg.Name_abc!App');
  });
  await t('free games: Epic promo feed parsing (free now vs upcoming vs plain discount)', () => {
    const fg = require('../src/freegames');
    const el = (title, id, cur, up, price) => ({ title, id, offerType: 'BASE_GAME', productSlug: title.toLowerCase().replace(/ /g, '-'), keyImages: [{ type: 'OfferImageWide', url: 'w' }, { type: 'OfferImageTall', url: 't' }],
      price: { totalPrice: { originalPrice: 1999, discountPrice: price, currencyCode: 'USD' } },
      promotions: { promotionalOffers: cur ? [{ promotionalOffers: [cur] }] : [], upcomingPromotionalOffers: up ? [{ promotionalOffers: [up] }] : [] } });
    const w = (pct, s, e) => ({ startDate: s, endDate: e, discountSetting: { discountPercentage: pct } });
    const r = fg.parseEpic({ data: { Catalog: { searchStore: { elements: [
      el('Free Now', 'a', w(0, '2026-12-03T16:00:00.000Z', '2026-12-10T16:00:00.000Z'), null, 0),
      el('Soon Free', 'b', null, w(0, '2026-12-10T16:00:00.000Z', '2026-12-17T16:00:00.000Z'), 1999),
      el('Just 30 Percent Off', 'c', w(70, '2026-12-03T16:00:00.000Z', '2026-12-10T16:00:00.000Z'), null, 1399),
    ] } } } });
    assert.deepStrictEqual(r.map((x) => [x.title, x.status]), [['Free Now', 'free'], ['Soon Free', 'upcoming']]);
    assert.strictEqual(r[0].endsAt, Date.parse('2026-12-10T16:00:00.000Z')); assert.ok(r[0].url.endsWith('/p/free-now'));
    const marked = fg.markOwned(r, [{ store: 'epic', name: 'Free Now', installed: false }]);
    assert.strictEqual(marked[0].owned, true); assert.strictEqual(marked[1].owned, false);
  });
  await t('free games: GamerPower giveaways (store detection, title cleanup, PC-only, expiry)', () => {
    const fg = require('../src/freegames');
    const r = fg.parseGamerPower([
      { id: 1, title: 'Cool Game (Steam) Key Giveaway', platforms: 'PC, Steam', status: 'Active', type: 'Game', worth: '$9.99', end_date: '2026-12-10 23:59:00', open_giveaway_url: 'https://www.gamerpower.com/open/x' },
      { id: 2, title: 'Pixel Thing (IndieGala) Giveaway', platforms: 'PC, DRM-Free', status: 'Active', type: 'Game', worth: 'N/A', end_date: 'N/A', open_giveaway_url: 'u' },
      { id: 3, title: 'Mobile Only Giveaway', platforms: 'Android, iOS', status: 'Active', type: 'Game', open_giveaway_url: 'u' },
      { id: 4, title: 'Some DLC Giveaway', platforms: 'PC, Steam', status: 'Active', type: 'DLC', open_giveaway_url: 'u' },
      { id: 5, title: 'Old Game Giveaway', platforms: 'PC, Steam', status: 'Expired', type: 'Game', open_giveaway_url: 'u' },
    ]);
    assert.deepStrictEqual(r.map((x) => [x.title, x.store]), [['Cool Game', 'steam'], ['Pixel Thing', 'indiegala']]);
    assert.strictEqual(r[0].endsAt, Date.parse('2026-12-10T23:59:00Z')); assert.strictEqual(r[1].endsAt, null); assert.strictEqual(r[0].originalPrice, '$9.99');
  });
  await t('actions: URIs per store', () => {
    assert.strictEqual(lib.actionFor({ store: 'steam', storeId: '252490' }, 'launch').uri, 'steam://rungameid/252490');
    assert.strictEqual(lib.actionFor({ store: 'steam', storeId: '252490' }, 'install').uri, 'steam://install/252490');
    assert.deepStrictEqual(lib.actionFor({ store: 'xbox', aumid: 'P_x!A' }, 'launch').run, ['explorer.exe', ['shell:AppsFolder\\P_x!A']]);
    assert.ok(lib.actionFor({ store: 'steam', installed: false }, 'folder').error);
  });
  await t('REAL steam: finds games across every library folder', async () => {
    const root = await steam.steamRoot(); if (!root) return console.log('    (Steam not installed, skipped)');
    const libs = steam.libraryFolders(root); const { games } = steam.scanInstalled(root);
    console.log(`    root=${root} libraries=${libs.length} games=${games.length}`);
    assert.ok(games.length > 0); assert.ok(games.every((g) => g.name && g.storeId));
    for (const l of libs) { const has = require('fs').readdirSync(l).some((f) => /^appmanifest_/.test(f)); if (has) assert.ok(games.some((g) => g.installDir.startsWith(l.replace(/steamapps$/, 'steamapps'))), 'no games from ' + l); }
  });
  await t('REAL epic: reads .item manifests', () => { const r = epic.scan(); console.log('    ' + r.games.map((g) => g.name).join(', ')); assert.ok(Array.isArray(r.games)); });
  console.log(`\n${n} tests passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
