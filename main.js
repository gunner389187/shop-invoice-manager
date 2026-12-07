'use strict';
const { app, BrowserWindow, Menu, Tray, shell, dialog, nativeImage, nativeTheme, safeStorage } = require('electron');
const path = require('path');
const { createServer } = require('./server/app');

const PORT = Number(process.env.SHOP_PORT) || 4100;
let win = null;
let tray = null;
let srv = null;
let quitting = false;

// Only one copy should run, since it owns the database and the network port.
if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 900, minWidth: 900, minHeight: 600,
    title: 'Shop Invoice Manager',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0F1115' : '#F3F4F6',
    icon: path.join(__dirname, 'public', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.loadURL(`http://localhost:${PORT}/`);
  // Open external links in the normal browser; keep the app on its own pages.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`http://localhost:${PORT}/`) || url.startsWith(`http://localhost:${PORT + 1}/`)) return { action: 'allow' };
    shell.openExternal(url); return { action: 'deny' };
  });
  // Closing the window keeps the server running in the tray so phones can still connect.
  win.on('close', e => {
    if (!quitting) { e.preventDefault(); win.hide(); }
  });
}

function createTray() {
  const icon = nativeImage.createFromDataURL(
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAxUlEQVR4XmNkQAOHHHn+o4tRE9jt/8KIbB4TMofWloMAuh1wB9DDchhAtgvsAHpaju4IxoGwHGcaGAjAQoyltvs+E6MMKzjsxItXL0ouwAYosRwECOkn6ABagwF3AFFpAATEJeVICoyXzx8RpX7ohACxPiIVDHgIDLgDRhMh0SEwbBMh0SFAqCAiN4SGTi4g14eEwICHwKgDBn8IEGrTEQKE9A98sxy9r0ZPALIbnAYGwhEwO+GJkJ6OQLYLJRfQwxHodgAAQ44+YlGLiqgAAAAASUVORK5CYII='
  );
  tray = new Tray(icon);
  tray.setToolTip(`Shop Invoice Manager — running on port ${PORT}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Shop Invoice Manager', click: () => { win.show(); win.focus(); } },
    { label: 'Open data folder', click: () => shell.openPath(app.getPath('userData')) },
    { type: 'separator' },
    { label: 'Quit (phones will disconnect)', click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on('double-click', () => { win.show(); win.focus(); });
}

// Passwords for email/texting are encrypted with Windows' per-user protection (DPAPI) when available.
const secrets = {
  encrypt: v => safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(v).toString('base64') : v,
  decrypt: v => v.startsWith('enc:') ? safeStorage.decryptString(Buffer.from(v.slice(4), 'base64')) : v
};

// Render an invoice's print view to PDF in a hidden window (used for downloads and email attachments).
let pdfQueue = Promise.resolve();
function renderPdf(invoiceId, style, port = PORT) {
  const job = pdfQueue.then(async () => {
    const w = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { contextIsolation: true, sandbox: true } });
    try {
      await w.loadURL(`http://localhost:${port}/#/invoice/${Number(invoiceId)}/print${style ? '?style=' + style : ''}`);
      await w.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const ready = await w.webContents.executeJavaScript(`!!document.querySelector('.print-wrap .inv') && [...document.images].every(i => i.complete) && document.fonts.status === 'loaded'`);
        if (ready) break;
        await new Promise(r => setTimeout(r, 150));
      }
      return await w.webContents.printToPDF({ pageSize: 'Letter', printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } });
    } finally { w.destroy(); }
  });
  pdfQueue = job.catch(() => {});
  return job;
}

app.whenReady().then(async () => {
  try {
    srv = await createServer({ dataDir: path.join(app.getPath('userData'), 'data'), port: PORT, renderPdf, secrets });
  } catch (err) {
    dialog.showErrorBox('Could not start', err.code === 'EADDRINUSE'
      ? `Port ${PORT} is already in use. Is Shop Invoice Manager already running?`
      : String(err.stack || err));
    app.exit(1);
    return;
  }
  createWindow();
  createTray();
});

app.on('before-quit', () => { quitting = true; if (srv) srv.close(); });
app.on('window-all-closed', e => { /* stay alive in tray */ });
