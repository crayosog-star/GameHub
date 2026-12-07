'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFile } = require('child_process');

const KEY = 'HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games';

// Parses `reg query /s` output into { subkeyId: { valueName: value } }
function parseReg(out) {
  const res = {}; let cur = null;
  for (const raw of out.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line) continue;
    if (/^HKEY_/i.test(line)) { const id = line.split('\\').pop(); cur = /^\d+$/.test(id) ? (res[id] = {}) : null; continue; }
    const m = /^\s+(\S+)\s+REG_\w+\s+(.*)$/.exec(line);
    if (m && cur) cur[m[1]] = m[2];
  }
  return res;
}

function galaxyClient() {
  const c = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean).map((p) => path.join(p, 'GOG Galaxy', 'GalaxyClient.exe'));
  return c.find((p) => fs.existsSync(p)) || null;
}

function toGames(reg) {
  const games = [];
  for (const [id, v] of Object.entries(reg)) {
    const name = v.gameName || v.GAMENAME;
    if (!name) continue;
    const dir = v.path || v.PATH || null;
    const exe = v.exe || v.EXE || null;
    games.push({
      id: 'gog:' + id, store: 'gog', storeId: id, name, installed: !!(dir && fs.existsSync(dir)),
      installDir: dir, exe, launchCommand: v.launchCommand || null, workingDir: v.workingDir || dir,
      sizeBytes: 0, lastPlayed: null,
    });
  }
  return games;
}

function scan(opts = {}) {
  return new Promise((resolve) => {
    if (opts.regOutput != null) { const games = toGames(parseReg(opts.regOutput)); return resolve({ games, info: `${games.length} installed` }); }
    execFile('reg', ['query', KEY, '/s'], { windowsHide: true, maxBuffer: 8 << 20 }, (err, out) => {
      if (err) return resolve({ games: [], info: 'GOG not installed (no registry entries)' });
      const games = toGames(parseReg(out));
      resolve({ games, info: `${games.length} installed` + '; GOG does not expose owned-but-not-installed games locally' });
    });
  });
}

// Cover art from GOG's public product API (no login), fetched lazily & cached by the caller.
function fetchArt(id) {
  return new Promise((resolve) => {
    https.get('https://api.gog.com/products/' + encodeURIComponent(id), { headers: { 'User-Agent': 'GameHub' } }, (res) => {
      let b = ''; res.on('data', (d) => (b += d));
      res.on('end', () => {
        try {
          const j = JSON.parse(b); const im = j.images || {};
          const fix = (u) => (u ? (u.startsWith('//') ? 'https:' + u : u) : null);
          resolve({ art: fix(im.logo2x || im.logo), artWide: fix(im.background) });
        } catch { resolve({}); }
      });
    }).on('error', () => resolve({})).setTimeout(8000, function () { this.destroy(); });
  });
}

module.exports = { scan, parseReg, toGames, galaxyClient, fetchArt };
