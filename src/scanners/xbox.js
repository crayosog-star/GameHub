'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

// Xbox / Microsoft Store PC games are GDK packages: their install folder holds a MicrosoftGame.Config.
// Packages are enumerated with Get-AppxPackage; display name + logo are read from that config file.
const PS = `
$ErrorActionPreference='SilentlyContinue'
$out = @()
foreach ($p in Get-AppxPackage) {
  if ($p.IsFramework -or $p.IsResourcePackage -or -not $p.InstallLocation) { continue }
  $cfg = Join-Path $p.InstallLocation 'MicrosoftGame.Config'
  if (-not (Test-Path -LiteralPath $cfg)) { continue }
  $appId = $null
  try { $appId = (Get-AppxPackageManifest $p).Package.Applications.Application | Select-Object -First 1 -ExpandProperty Id } catch {}
  $out += [pscustomobject]@{ name=$p.Name; family=$p.PackageFamilyName; location=$p.InstallLocation; appId=$appId; cfg=[IO.File]::ReadAllText($cfg) }
}
if ($out.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject @($out) -Depth 3 -Compress }
`;

function attr(xml, tag, name) {
  const t = new RegExp('<' + tag + '\\b([^>]*)>', 'i').exec(xml);
  if (!t) return null;
  const a = new RegExp('\\b' + name + '\\s*=\\s*"([^"]*)"', 'i').exec(t[1]);
  return a ? a[1] : null;
}
const unesc = (s) => s && s.replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function toGames(rows) {
  const games = [];
  for (const r of rows) {
    const cfg = r.cfg || '';
    let name = unesc(attr(cfg, 'ShellVisuals', 'DefaultDisplayName'));
    if (!name || /^ms-resource:/i.test(name)) name = r.name;
    const exeName = attr(cfg, 'Executable', 'Name');
    const logo = ['Square480x480Logo', 'Square150x150Logo', 'StoreLogo'].map((k) => attr(cfg, 'ShellVisuals', k)).find(Boolean);
    const logoPath = logo && fs.existsSync(path.join(r.location, logo)) ? path.join(r.location, logo) : null;
    // Packages live in ...\\WindowsApps; the user-visible folder is usually <drive>:\\XboxGames\\<Title>\\Content
    games.push({
      id: 'xbox:' + r.family, store: 'xbox', storeId: r.family, name, installed: true,
      installDir: r.location, exe: exeName ? path.join(r.location, exeName) : null,
      desc: (unesc(attr(cfg, 'ShellVisuals', 'Description')) || '').replace(/^ms-resource:.*/i, ''),
      aumid: r.appId ? `${r.family}!${r.appId}` : null, sizeBytes: 0, lastPlayed: null, artFile: logoPath,
    });
  }
  return games;
}

// Prefer the user-visible <drive>:\\XboxGames\\<Title>\\Content folder for "open file location" (WindowsApps is locked down).
function visibleFolder(game) {
  const roots = [];
  for (const L of 'CDEFGHIJ') roots.push(`${L}:\\XboxGames`);
  const key = (game.name || '').toLowerCase();
  for (const r of roots) {
    try {
      for (const d of fs.readdirSync(r)) if (d.toLowerCase() === key) { const c = path.join(r, d, 'Content'); return fs.existsSync(c) ? c : path.join(r, d); }
    } catch { /* drive/folder missing */ }
  }
  return null;
}

function scan(opts = {}) {
  return new Promise((resolve) => {
    if (opts.rows) { const games = toGames(opts.rows); return resolve({ games, info: `${games.length} installed` }); }
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS],
      { windowsHide: true, maxBuffer: 32 << 20, timeout: 60000 }, (err, out) => {
        if (err) return resolve({ games: [], info: 'Xbox scan failed: ' + err.message });
        try {
          const rows = JSON.parse(out.trim() || '[]');
          const games = toGames(Array.isArray(rows) ? rows : [rows]);
          for (const g of games) { const v = visibleFolder(g); if (v) g.visibleDir = v; }
          resolve({ games, info: `${games.length} installed; Xbox does not expose owned-but-not-installed games locally` });
        } catch (e) { resolve({ games: [], info: 'Xbox scan parse error: ' + e.message }); }
      });
  });
}

module.exports = { scan, toGames, attr };
