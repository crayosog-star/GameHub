'use strict';
// EA app / Origin: installed games are found two ways —
//  1. registry: HKLM\SOFTWARE\(WOW6432Node\)EA Games\<Title> -> "Install Dir"
//  2. folders: <drive>:\Program Files\EA Games, ...\Origin Games, ...\Electronic Arts, <drive>:\EA Games, each game folder holding
//     __Installer\installerdata.xml (gives the title and content id).
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const REG_KEYS = ['HKLM\\SOFTWARE\\WOW6432Node\\EA Games', 'HKLM\\SOFTWARE\\EA Games'];
const SKIP = /^(EA Desktop|EA Core|Origin|EA Launcher|Support|__Installer|Redist|DirectX)$/i;

function parseReg(out) {
  const res = []; let cur = null;
  for (const raw of out.split(/\r?\n/)) {
    const line = raw.trimEnd(); if (!line) continue;
    if (/^HKEY_/i.test(line)) { cur = { key: line.split('\\').pop(), v: {} }; res.push(cur); continue; }
    const m = /^\s+(.+?)\s{2,}REG_\w+\s+(.*)$/.exec(line);
    if (m && cur) cur.v[m[1].trim()] = m[2];
  }
  return res;
}

function readInstallerData(dir) {
  for (const rel of ['__Installer\\installerdata.xml', 'installerdata.xml']) {
    try {
      const xml = fs.readFileSync(path.join(dir, rel), 'utf8');
      const title = (/<gameTitle[^>]*>\s*([^<]+?)\s*</.exec(xml) || [])[1] || (/<title[^>]*>\s*([^<]+?)\s*</.exec(xml) || [])[1] || '';
      const ids = [...xml.matchAll(/<contentID>\s*([^<\s]+)\s*</g)].map((m) => m[1]);
      return { title: title.replace(/&amp;/g, '&').replace(/&apos;/g, "'"), ids };
    } catch { /* not there */ }
  }
  return null;
}

// biggest top-level .exe that isn't an uninstaller / helper: a reasonable direct-launch fallback
function guessExe(dir) {
  try {
    const exes = fs.readdirSync(dir).filter((f) => /\.exe$/i.test(f) && !/^(unins|cleanup|touchup|activation|eadm|crash|dxsetup|vcredist)/i.test(f))
      .map((f) => ({ f, size: fs.statSync(path.join(dir, f)).size })).sort((a, b) => b.size - a.size);
    return exes[0] ? path.join(dir, exes[0].f) : null;
  } catch { return null; }
}

function roots() {
  const out = [];
  for (const d of 'CDEFGH') {
    for (const p of ['Program Files\\EA Games', 'Program Files (x86)\\Origin Games', 'Program Files\\Electronic Arts', 'Program Files (x86)\\Electronic Arts', 'EA Games', 'Games\\EA Games', 'Origin Games', 'XboxGames\\EA']) {
      const r = `${d}:\\${p}`; if (fs.existsSync(r)) out.push(r);
    }
  }
  return out;
}

function toGame(dir, name, ids) {
  const norm = dir.replace(/[\\/]+$/, '');
  const id = (ids && ids[0]) || path.basename(norm);
  return { id: 'ea:' + id, store: 'ea', storeId: String(id), name: name || path.basename(norm), installed: true, installDir: norm, exe: guessExe(norm), sizeBytes: 0, lastPlayed: null,
    launchUri: ids && ids[0] ? `origin2://game/launch/?offerIds=${encodeURIComponent(ids[0])}` : null };
}

function query(key) { return new Promise((resolve) => execFile('reg', ['query', key, '/s'], { windowsHide: true, maxBuffer: 8 << 20 }, (e, o) => resolve(e ? '' : o))); }

async function scan(opts = {}) {
  const byDir = new Map();
  const add = (dir, name, ids) => { const k = dir.toLowerCase().replace(/[\\/]+$/, ''); if (fs.existsSync(dir) && !byDir.has(k)) byDir.set(k, toGame(dir, name, ids)); };
  const regOuts = opts.regOutput != null ? [opts.regOutput] : await Promise.all(REG_KEYS.map(query));
  for (const o of regOuts) for (const e of parseReg(o)) {
    const dir = e.v['Install Dir'] || e.v.InstallDir; if (!dir || SKIP.test(e.key)) continue;
    const d = readInstallerData(dir); add(dir, (d && d.title) || e.v.DisplayName || e.key, d && d.ids);
  }
  for (const r of opts.roots || roots()) {
    let kids = []; try { kids = fs.readdirSync(r, { withFileTypes: true }).filter((k) => k.isDirectory() && !SKIP.test(k.name)); } catch { continue; }
    for (const k of kids) { const dir = path.join(r, k.name); const d = readInstallerData(dir); if (d) add(dir, d.title || k.name, d.ids); }
  }
  const games = [...byDir.values()];
  return { games, info: `${games.length} installed; EA does not expose owned-but-not-installed games locally` };
}

module.exports = { scan, parseReg, readInstallerData };
