'use strict';
const path = require('path');
const { app, BrowserWindow, ipcMain, net, clipboard, shell } = require('electron');
const { detectAll } = require('./lib/targets');
const odoo = require('./lib/odoo');
const { runInstall } = require('./lib/installer');
const { configDirs } = require('./lib/paths');
const { RELEASES_URL, checkUpdate, downloadUpdate } = require('./lib/update');

// Mode test : `--sandbox <dossier>` ecrit les configs dans ce dossier au lieu du vrai profil.
const sbIdx = process.argv.indexOf('--sandbox');
if (sbIdx > -1 && process.argv[sbIdx + 1]) process.env.NALIOS_MCP_SANDBOX = path.resolve(process.argv[sbIdx + 1]);
// Profil Chromium separe en mode test : le mode test et le mode reel peuvent tourner en meme temps
if (process.env.NALIOS_MCP_SANDBOX) app.setPath('userData', path.join(process.env.NALIOS_MCP_SANDBOX, 'electron-profile'));
// Une seule fenetre par mode : un second lancement remet la fenetre existante au premier plan
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

let win;

function createWindow() {
  win = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 900,
    minHeight: 640,
    title: 'Nalios MCP Installer',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: '#FFFFFF',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Les liens externes s'ouvrent dans le navigateur, jamais dans l'app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

// net.fetch passe par la pile reseau de Chromium : proxy et certificats du systeme
// (indispensable sur les reseaux d'entreprise avec inspection HTTPS).
const fetchFn = (url, opts) => net.fetch(url, opts);

ipcMain.handle('env:prereqs', () => require('./lib/system').checkPrereqs());

ipcMain.handle('env:info', () => ({
  platform: process.platform,
  sandbox: configDirs().sandbox,
  version: app.getVersion(),
  targets: detectAll(),
}));

ipcMain.handle('odoo:analyze', async (_e, url) => {
  try { return { ok: true, ...(await odoo.analyze(fetchFn, url)) }; }
  catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('odoo:test', async (_e, params) => {
  try { return await odoo.testLogin(fetchFn, params); }
  catch (e) { return { ok: false, reason: 'network', message: e.message }; }
});

let installing = false;
ipcMain.handle('install:run', async (e, payload) => {
  if (installing) return { ok: false, error: 'Installation deja en cours' };
  if (updating) return { ok: false, error: 'Mise à jour de l\'application en cours.' };
  installing = true;
  const secret = payload.apiKey;
  const redact = (s) => (secret ? String(s).split(secret).join('********') : String(s));
  const send = (ch, data) => { if (!e.sender.isDestroyed()) e.sender.send(ch, data); };
  try {
    return await runInstall(payload, {
      step: (id, status, detail) => send('install:step', { id, status, detail: detail ? redact(detail) : '' }),
      log: (line) => send('install:log', redact(line)),
    });
  } catch (err) {
    send('install:log', redact(err.stack || err.message));
    return { ok: false, error: redact(err.message) };
  } finally {
    installing = false;
  }
});

// Mise a jour. NALIOS_MCP_FAKE_VERSION simule une version plus ancienne (dev).
let update = null;
let updating = false;
ipcMain.handle('update:check', async () => {
  update = await checkUpdate(fetchFn, {
    current: process.env.NALIOS_MCP_FAKE_VERSION || app.getVersion(),
    platform: process.platform,
    arch: process.arch,
  });
  return update && { version: update.version };
});
ipcMain.handle('update:download', async (e) => {
  if (!update || updating) return { ok: false, error: 'Aucune mise à jour à télécharger.' };
  if (installing) return { ok: false, error: 'Attendez la fin de l\'installation en cours.' };
  updating = true;
  try {
    const file = await downloadUpdate(fetchFn, update, app.getPath('downloads'), (pct) => {
      if (!e.sender.isDestroyed()) e.sender.send('update:progress', pct);
    });
    // Libere l'instance unique avant d'ouvrir la nouvelle version, sinon elle se refermerait aussitot
    app.releaseSingleInstanceLock();
    const err = await shell.openPath(file);
    if (err) {
      shell.showItemInFolder(file);
      return { ok: false, error: 'Téléchargé, mais Windows ou macOS a refusé de l\'ouvrir. Ouvrez-le depuis Téléchargements.' };
    }
    setTimeout(() => app.quit(), 1500);
    return { ok: true, file };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    updating = false;
  }
});
ipcMain.handle('update:page', () => { shell.openExternal(RELEASES_URL); return true; });

ipcMain.handle('clipboard:write', (_e, text) => { clipboard.writeText(String(text)); return true; });
ipcMain.handle('shell:showItem', (_e, p) => { shell.showItemInFolder(String(p)); return true; });
ipcMain.handle('shell:openExternal', (_e, url) => {
  if (/^https:\/\//.test(url)) shell.openExternal(url);
  return true;
});

// Captures d'ecran de controle (dev) : NALIOS_MCP_CAPTURE=<dossier> enregistre chaque ecran puis quitte.
async function captureScreens(dir) {
  const fs = require('fs');
  fs.mkdirSync(dir, { recursive: true });
  const wc = win.webContents;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name) => { await wait(600); fs.writeFileSync(path.join(dir, name), (await wc.capturePage()).toPNG()); };
  await wait(1200);
  await wc.executeJavaScript("document.getElementById('server-name').value='autre'; refreshStep1();");
  await shot('1-outils.png');
  await wc.executeJavaScript("document.getElementById('server-name').value='odoo'; refreshStep1();");
  await wc.executeJavaScript("document.getElementById('to-2').disabled=false; document.getElementById('to-2').click(); document.getElementById('url').value='nalios.odoo.com'; document.getElementById('analyze').click();");
  await wait(4000);
  await shot('2-odoo.png');
  await wc.executeJavaScript("go(3)");
  await shot('3-installation.png');
  app.quit();
}

app.whenReady().then(() => {
  createWindow();
  if (process.env.NALIOS_MCP_CAPTURE) win.webContents.once('did-finish-load', () => captureScreens(process.env.NALIOS_MCP_CAPTURE));
});
app.on('window-all-closed', () => app.quit());
