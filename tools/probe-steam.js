'use strict';
// Dev probe: runs the real Steam parser against the signed-in games page (uses the saved sign-in session).
const { app, BrowserWindow } = require('electron');
const path = require('path');
app.setPath('userData', path.join(app.getPath('appData'), 'GameHub'));
const acc = require('../src/accounts');
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { partition: 'persist:steam', sandbox: true } });
  await w.loadURL('https://steamcommunity.com/my/games/?tab=all');
  const html = await w.webContents.executeJavaScript(`fetch(location.href, { credentials: 'include' }).then((r) => r.text())`);
  const r = acc.parseSteamHtml(html);
  console.log('games:', r.games.length, 'steamId:', r.steamId, '\n' + r.games.slice(0, 6).map((g) => `${g.appid} ${g.name} ${g.playtimeMin}min`).join('\n'));
  app.quit();
});
