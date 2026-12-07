'use strict';
// Scans this PC's real launchers and prints a summary (no UI).
const lib = require('../src/library');
(async () => {
  const r = await lib.scanAll({});
  console.log(r.status);
  const by = {};
  for (const g of r.games) (by[g.store] = by[g.store] || []).push(g);
  for (const [s, l] of Object.entries(by)) {
    console.log(`\n== ${s} (${l.length})`);
    for (const g of l.sort((a, b) => a.name.localeCompare(b.name))) console.log(`  ${g.installed ? 'I' : g.partial ? 'p' : '-'} ${g.name}  [${g.storeId}]  ${g.installDir || ''}`);
  }
})();
