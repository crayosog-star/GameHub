<p align="center"><img src="docs/banner.png" alt="GameHub: every PC game you own, in one place" width="100%"></p>

<p align="center">
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-7d8dff?style=for-the-badge">
  <img alt="Electron" src="https://img.shields.io/badge/built%20with-Electron-b479ff?style=for-the-badge">
  <img alt="Stores" src="https://img.shields.io/badge/stores-6-4ade80?style=for-the-badge">
</p>

<p align="center"><b>One window for Steam, Epic, GOG, Xbox, EA and Ubisoft.</b><br>See everything you own, launch or install with one click, and never miss a free game.</p>

<p align="center"><img src="docs/screenshots/library.png" alt="GameHub library view" width="900"></p>
<p align="center"><sub>Screenshots use a sample library, not a real account.</sub></p>

| | | |
|:--|:--|:--|
| **One library**<br>Every store, one cover-art grid | **One click**<br>Launch, Install, Open file location | **Free games radar**<br>What is free now, and when it ends |
| **Instant start**<br>Cached library, quiet refresh | **Game info**<br>Description and latest updates | **Private by design**<br>Passwords never touch the app |

## Why

Your games are scattered across half a dozen launchers, each with its own window, its own login and its own idea of what "library" means. GameHub pulls them into a single dark, fast, cover-art-first window. See everything you own, **Launch** what's installed, **Install** what isn't, and never miss a free game again.

## What it does

### One library for every store
Reads Steam, Epic, GOG and the Microsoft Store / Xbox app straight from your PC (plus EA and Ubisoft installs), with **no logins needed** for installed games. Link your accounts and it also lists everything you *own but haven't installed*, greyed out with an Install button.

### Launch, Install, Open file location
Every game gets the right action for its store: Steam, Epic, GOG Galaxy, Xbox and the rest all launch and install through their own launchers. **Open file location** jumps to the install folder.

### Instant startup
The library is cached, so the window opens fully populated and refreshes quietly in the background.

### Real cover art, always
Steam's local art cache, then the Steam CDN, then the Steam store, then an exact-title lookup for Epic/GOG/Xbox games, then the game's own logo. A plain letter tile is the last resort.

<p align="center">
  <img src="docs/screenshots/details.png" alt="Game detail panel" width="900">
</p>

### Click a game to learn about it
A slide-out About panel shows a description, genres, developer, release date and the **latest official announcements / changelog**, so you can see what changed since you last played.

### Free games radar
The **Free games** page shows what's claimable right now: the store, original price, and a live countdown to expiry. It also lists what's coming up next. Sources are Epic's weekly giveaways (exact end times), Steam 100%-off promotions, GOG giveaways, and a public giveaway feed (itch.io, IndieGala, Steam keys and more). Games already in your library are tucked away so you only see what you can actually claim. A desktop notification tells you when a new one appears.

**Claim** opens the store's page in a GameHub window using *your own* sign-in, and you click the final "Get" yourself. GameHub never claims anything on its own.

<p align="center">
  <img src="docs/screenshots/free.png" alt="Free games page" width="900">
</p>

### Search, filter, sort
`Ctrl+F` to search. Filter by store or installed / not installed. Sort by name, recently played or size. A **Recently played** row sits at the top.

## Run it

```powershell
npm install      # first time only
npm start
```

Portable build (no installer): `npm run package` creates `dist\GameHub-win32-x64\GameHub.exe`.
Tests: `npm test`. `npm run scan` prints what was found on your PC.

Requires Windows 10/11 and Node.js.

## What it reads

| Store | Installed games from | Launch | Install |
|---|---|---|---|
| Steam | `libraryfolders.vdf` → every library's `appmanifest_*.acf` | `steam://rungameid/ID` | `steam://install/ID` |
| Epic | `ProgramData\Epic\EpicGamesLauncher\Data\Manifests\*.item` | `com.epicgames.launcher://apps/…?action=launch` | `…?action=install` |
| GOG | `HKLM\SOFTWARE\WOW6432Node\GOG.com\Games` | Galaxy `/command=runGame`, else the exe | `goggalaxy://openGameView/ID` |
| Xbox / MS Store | `Get-AppxPackage` + `MicrosoftGame.Config` | `explorer shell:AppsFolder\<AUMID>` | Microsoft Store page |
| EA app | registry + `installerdata.xml` | `origin2://…` or the exe | EA app |
| Ubisoft Connect | `Ubisoft\Launcher\Installs` registry | `uplay://launch/ID/0` | `uplay://install/ID/0` |

## Linking accounts (the whole library)

Settings → **Link account**. A window opens on the store's *own* login page; GameHub never sees your password.

- **Steam**: sign in on steamcommunity.com; your games page is read for the full owned list and playtime (no API key).
- **Epic / GOG**: standard OAuth with the launcher client ids (the unofficial flow Heroic, Legendary and Playnite use). Only a refresh token is kept, encrypted with Windows DPAPI. This could break if the stores change things.
- **Xbox / Microsoft Store**: no way to read the full owned library, so installed games only.
- **EA / Ubisoft**: linking is experimental and currently unreliable. Installed games work fine.

## Privacy

- Tokens are encrypted with Windows DPAPI and stored only in `%APPDATA%\GameHub`; nothing sensitive is in this repo.
- The UI never sends paths or URLs to the main process, only a game id plus `launch | install | folder`; the app builds the command itself. Remote content is limited to cover images and the store pages above.
- Unlinking removes tokens and login cookies.

## Built with

Electron, plain HTML/CSS/JS (no framework), a locked-down preload bridge and CSP.

## Developer notes

- `npx electron . --smoke` checks the UI renders headlessly. `npx electron . --shot out.png [--demo] [--click "<selector>"]` renders the hidden window to a PNG (`--demo` swaps in the sample library used for the screenshots above).
- Steam tool entries (Proton, redistributables, Wallpaper Engine, SteamVR) are hidden via a list in `src/scanners/steam.js`.
- Detail info is cached 12 h in `details-cache.json`, the free-games list in `free-games.json`, art lookups in `art-cache.json`.
- Free-game giveaway data comes from [GamerPower](https://www.gamerpower.com), plus Epic, Steam and GOG's public endpoints.
- GameHub is an independent project and is not affiliated with Valve, Epic Games, GOG, Microsoft, EA or Ubisoft.
