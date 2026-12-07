'use strict';
// Renders src/ui/logo.svg into assets/icon.png (512) and a multi-size assets/icon.ico.
// Run with:  npx electron tools/make-icon.js   (uses a hidden window: nothing appears on screen)
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(root, 'src', 'ui', 'logo.svg'), 'utf8');

async function renderBase() {
  const size = 512;
  const w = new BrowserWindow({ show: false, width: size, height: size, useContentSize: true, frame: false, transparent: true });
  const html = '<html><body style="margin:0;background:transparent;overflow:hidden">' + svg.replace('<svg ', '<svg width="512" height="512" ') + '</body></html>';
  const tmp = path.join(require('os').tmpdir(), 'gameHub-icon.html'); fs.writeFileSync(tmp, html); await w.loadFile(tmp);
  await new Promise((r) => setTimeout(r, 400));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  w.destroy();
  return img;
}

app.whenReady().then(async () => {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = [];
  const base = await renderBase();
  for (const s of sizes) pngs.push(base.resize({ width: s, height: s, quality: 'best' }).toPNG());
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(root, 'assets', 'icon.png'), base.toPNG());
  const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  const dir = Buffer.alloc(16 * sizes.length); let off = 6 + dir.length;
  sizes.forEach((s, i) => { const o = i * 16; dir[o] = s >= 256 ? 0 : s; dir[o + 1] = s >= 256 ? 0 : s; dir.writeUInt16LE(1, o + 4); dir.writeUInt16LE(32, o + 6); dir.writeUInt32LE(pngs[i].length, o + 8); dir.writeUInt32LE(off, o + 12); off += pngs[i].length; });
  fs.writeFileSync(path.join(root, 'assets', 'icon.ico'), Buffer.concat([head, dir, ...pngs]));
  console.log('icons written');
  app.quit();
});
