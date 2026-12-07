'use strict';
// Renders docs/banner.png (README hero) from the logo + a library screenshot. Run: npx electron tools/make-banner.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(root, 'src', 'ui', 'logo.svg'), 'utf8').replace('<svg ', '<svg width="96" height="96" ');
const shot = require('url').pathToFileURL(path.join(root, 'docs', 'screenshots', 'library.png')).href;
const shot2 = require('url').pathToFileURL(path.join(root, 'docs', 'screenshots', 'details.png')).href;
const chip = (c, t) => `<span class="chip"><i style="background:${c}"></i>${t}</span>`;
const html = `<html><body style="margin:0"><style>
*{box-sizing:border-box}
body{width:1280px;height:480px;overflow:hidden;font-family:"Segoe UI Variable","Segoe UI",sans-serif;color:#e9ecf5;
 background:radial-gradient(900px 420px at 85% 10%,#2a2f66 0%,transparent 60%),radial-gradient(600px 400px at 0% 100%,#3a1f66 0%,transparent 60%),#0a0c12;position:relative}
.l{position:absolute;left:64px;top:44px;width:640px}
h1{font-size:72px;margin:12px 0 4px;letter-spacing:-2px;background:linear-gradient(135deg,#9aa7ff,#c88bff);-webkit-background-clip:text;color:transparent;font-weight:800}
p{font-size:26px;line-height:1.35;margin:0 0 20px;color:#c9cfe4}
.chip{display:inline-flex;align-items:center;gap:8px;margin:0 8px 10px 0;padding:6px 12px;border-radius:99px;background:#ffffff10;border:1px solid #ffffff1f;font-size:16px;font-weight:600}
.chip i{width:10px;height:10px;border-radius:50%;display:block}
.w{position:absolute;border-radius:16px;border:1px solid #ffffff26;box-shadow:0 30px 70px #000c,0 0 80px #7d8dff33;overflow:hidden;background:#0a0c12}
.w img{display:block;width:100%}
</style>
<div class="l">${svg}<h1>GameHub</h1><p>Every PC game you own, in one place. Play, install and claim free games.</p>
${chip('#4cb4ff', 'Steam')}${chip('#e8ebf5', 'Epic')}${chip('#b86bff', 'GOG')}${chip('#4ade80', 'Xbox')}${chip('#ff6b5e', 'EA')}${chip('#4f7cff', 'Ubisoft')}</div>
<div class="w" style="left:700px;top:60px;width:560px;height:360px;transform:rotate(-3deg)"><img src="${shot}"></div>
<div class="w" style="left:930px;top:150px;width:360px;height:400px;transform:rotate(-3deg)"><img src="${shot2}" style="width:560px;margin-left:-300px"></div>
</body></html>`;
app.whenReady().then(async () => {
  console.log('start'); const w = new BrowserWindow({ show: false, width: 1280, height: 480, useContentSize: true, webPreferences: { offscreen: false } }); w.webContents.on('console-message',()=>{});
  const tmp = path.join(os.tmpdir(), 'gh-banner.html'); fs.writeFileSync(tmp, html); await w.loadFile(tmp);
  await new Promise((r) => setTimeout(r, 800));
  fs.writeFileSync(path.join(root, 'docs', 'banner.png'), (await w.webContents.capturePage()).toPNG());
  console.log('banner written'); app.quit();
});
