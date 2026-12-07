'use strict';
// Builds a portable app: dist/GameHub-win32-x64/GameHub.exe  (same approach as Wipewatch: reuse node_modules/electron/dist, no downloads).
const fs = require('fs'), path = require('path');
const { rcedit } = require('rcedit');
const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const out = path.join(root, 'dist', 'GameHub-win32-x64'), exe = path.join(out, 'GameHub.exe');
(async () => {
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
  fs.cpSync(path.join(root, 'node_modules', 'electron', 'dist'), out, { recursive: true });
  fs.renameSync(path.join(out, 'electron.exe'), exe);
  fs.rmSync(path.join(out, 'resources', 'default_app.asar'), { force: true });
  const app = path.join(out, 'resources', 'app'); fs.mkdirSync(app, { recursive: true });
  fs.cpSync(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  fs.cpSync(path.join(root, 'assets'), path.join(app, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: pkg.name, productName: pkg.productName, version: pkg.version, main: pkg.main }, null, 2));
  await rcedit(exe, { icon: path.join(root, 'assets', 'icon.ico'), 'version-string': { ProductName: 'GameHub', FileDescription: 'GameHub - all your PC games', CompanyName: 'GameHub', InternalName: 'GameHub', OriginalFilename: 'GameHub.exe' }, 'file-version': pkg.version, 'product-version': pkg.version });
  console.log('Built ' + exe);
})().catch((e) => { console.error(e); process.exit(1); });
