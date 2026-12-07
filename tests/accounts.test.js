'use strict';
// Parser/merge tests for linked-account data (live logins can't be automated: they need the user's own sign-in).
const assert = require('assert');
const lib = require('../src/library');
const Module = require('module');
const real = Module._load; Module._load = function (r, ...a) { return r === 'electron' ? { app: { getPath: () => '.' }, BrowserWindow: class {}, safeStorage: {}, session: {} } : real.call(this, r, ...a); };
const acc = require('../src/accounts');
// Same shape as Steam's real page: a JSON string embedded in a script, so quotes arrive as \" and name escapes as \\u0027
const q = '\\"';
const html = 'x{' + q + 'appid' + q + ':739630,' + q + 'name' + q + ':' + q + 'Phasmophobia' + q + ',' + q + 'playtime_forever' + q + ':6775,' + q + 'playtime_disconnected' + q + ':2,' + q + 'rtime_last_played' + q + ':1767934374,' + q + 'capsule_filename' + q + ':' + q + 'a' + q + '},'
  + '{' + q + 'appid' + q + ':1,' + q + 'name' + q + ':' + q + 'Baldur\\\\u0027s \\\\u0026 Co' + q + ',' + q + 'playtime_forever' + q + ':0}';
const g = acc.parseSteamHtml(html).games;
assert.strictEqual(g.length, 2); assert.strictEqual(g[0].name, 'Phasmophobia'); assert.strictEqual(g[0].playtimeMin, 6775); assert.strictEqual(g[0].lastPlayed, 1767934374000);
assert.strictEqual(g[1].name, "Baldur's & Co");
(async () => {
  const r = await lib.scanAll({}, { steam: [{ appid: '999999999', name: 'Owned Not Installed', playtimeMin: 5 }], epic: [{ appName: 'abc', namespace: 'ns', catalogItemId: 'ci', name: 'Epic Owned' }], gog: [{ id: '7', name: 'GOG Owned' }], notes: { steam: '1 owned' } });
  const f = (id) => r.games.find((x) => x.id === id);
  assert.ok(f('steam:999999999') && !f('steam:999999999').installed && f('steam:999999999').art.includes('999999999'));
  assert.ok(f('epic:abc').installUri.includes('action=install')); assert.ok(f('gog:7'));
  assert.ok(f('steam:252490') && f('steam:252490').installed, 'installed games survive the merge');
  console.log('ok  accounts: parse + merge'); 
})().catch((e) => { console.error(e); process.exit(1); });
