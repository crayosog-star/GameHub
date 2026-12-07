'use strict';
// Ubisoft Connect records every installed game under HKLM\SOFTWARE\WOW6432Node\Ubisoft\Launcher\Installs\<gameId>\InstallDir.
// The registry has no title, so the name is taken from the install folder (cover art is then matched online by name).
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const KEYS = ['HKLM\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs', 'HKLM\\SOFTWARE\\Ubisoft\\Launcher\\Installs'];

function parse(out) {
  const res = {}; let cur = null;
  for (const raw of out.split(/\r?\n/)) {
    const line = raw.trimEnd(); if (!line) continue;
    if (/^HKEY_/i.test(line)) { const id = line.split('\\').pop(); cur = /^\d+$/.test(id) ? (res[id] = {}) : null; continue; }
    const m = /^\s+(\S+)\s+REG_\w+\s+(.*)$/.exec(line);
    if (m && cur) cur[m[1]] = m[2];
  }
  return res;
}

function toGames(reg, exists = fs.existsSync) {
  const games = [];
  for (const [id, v] of Object.entries(reg)) {
    const dir = (v.InstallDir || '').replace(/[\\/]+$/, '');
    if (!dir) continue;
    games.push({ id: 'ubisoft:' + id, store: 'ubisoft', storeId: id, name: path.basename(dir.replace(/\//g, '\\')) || ('Ubisoft game ' + id), installed: exists(dir),
      installDir: dir, sizeBytes: 0, lastPlayed: null });
  }
  return games;
}

function query(key) {
  return new Promise((resolve) => execFile('reg', ['query', key, '/s'], { windowsHide: true, maxBuffer: 8 << 20 }, (err, out) => resolve(err ? '' : out)));
}

async function scan(opts = {}) {
  const outs = opts.regOutput != null ? [opts.regOutput] : await Promise.all(KEYS.map(query));
  const seen = new Map();
  for (const o of outs) for (const g of toGames(parse(o), opts.exists)) seen.set(g.id, g);
  const games = [...seen.values()];
  return { games, info: `${games.length} installed; Ubisoft does not expose owned-but-not-installed games locally` };
}

module.exports = { scan, parse, toGames };
