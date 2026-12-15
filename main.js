'use strict';
const { app, BrowserWindow, Menu, Tray, shell, dialog, nativeImage, nativeTheme, safeStorage } = require('electron');
const path = require('path');
const { execFile } = require('child_process');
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

// ---------- Windows network helpers (so phones on the Wi-Fi can reach this computer) ----------
function ps(command, timeout = 15000) {
  return new Promise(resolve => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
    { windowsHide: true, timeout }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || (err && err.message) || '').trim() })));
}
const windowsHelpers = process.platform !== 'win32' ? null : {
  // Which networks this computer is on, and whether Windows treats each as Private (phones can connect) or Public (blocked).
  async network() {
    const r = await ps("Get-NetConnectionProfile | Select-Object Name,InterfaceAlias,NetworkCategory,IPv4Connectivity | ConvertTo-Json -Compress");
    let list = [];
    try { const j = JSON.parse(r.out || '[]'); list = (Array.isArray(j) ? j : [j]).map(n => ({ name: n.Name, adapter: n.InterfaceAlias, category: ({ 0: 'Public', 1: 'Private', 2: 'Domain' })[n.NetworkCategory] ?? String(n.NetworkCategory) })); } catch {}
    const fw = await ps(`$p='${process.execPath.replace(/'/g, "''")}'; Get-NetFirewallApplicationFilter -Program $p -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object Direction -eq 'Inbound' | Select-Object Action,Enabled,Profile | ConvertTo-Json -Compress`);
    let rules = [];
    try { const j = JSON.parse(fw.out || '[]'); rules = (Array.isArray(j) ? j : [j]).filter(Boolean).map(x => ({ action: ({ 2: 'Allow', 4: 'Block' })[x.Action] ?? String(x.Action), enabled: String(x.Enabled) === '1' || x.Enabled === true || String(x.Enabled) === 'True', profile: x.Profile })); } catch {}
    const blocked = rules.some(x => x.enabled && x.action === 'Block');
    const allowed = rules.some(x => x.enabled && x.action === 'Allow');
    return { networks: list, firewall: blocked ? 'blocked' : allowed ? 'allowed' : 'unknown', exe: process.execPath };
  },
  // Removes any old "block" rules for this app and allows it (and port ${PORT}) on Private and Domain networks.
  // Windows shows its "Do you want to allow this app to make changes" prompt first.
  async allowFirewall() {
    const exe = process.execPath.replace(/"/g, '');
    const cmds = [
      `netsh advfirewall firewall delete rule name=all program="${exe}"`,
      `netsh advfirewall firewall delete rule name="Shop Invoice Manager (port ${PORT})"`,
      `netsh advfirewall firewall add rule name="Shop Invoice Manager" dir=in action=allow program="${exe}" enable=yes profile=private,domain`,
      `netsh advfirewall firewall add rule name="Shop Invoice Manager (port ${PORT})" dir=in action=allow protocol=TCP localport=${PORT} enable=yes profile=private,domain`
    ].join(' & ');
    const r = await ps(`$p = Start-Process -FilePath cmd.exe -ArgumentList '/c ${cmds.replace(/'/g, "''")}' -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode`, 60000);
    if (!r.ok && /cancel/i.test(r.err)) return { ok: false, error: 'Windows didn’t get permission (the “allow changes” prompt was declined).' };
    const after = await windowsHelpers.network();
    return { ok: after.firewall === 'allowed', firewall: after.firewall, error: after.firewall === 'allowed' ? '' : 'Windows didn’t accept the change. Try again, or allow “Shop Invoice Manager” in Windows Security → Firewall → Allow an app through firewall.' };
  },
  openNetworkSettings() { shell.openExternal('ms-settings:network-status'); return { ok: true }; },
  openFirewallSettings() { execFile('control.exe', ['firewall.cpl'], { windowsHide: false }, () => {}); return { ok: true }; }
};

app.whenReady().then(async () => {
  try {
    srv = await createServer({ dataDir: path.join(app.getPath('userData'), 'data'), port: PORT, renderPdf, secrets, windows: windowsHelpers,
      driveHooks: { oauthListen: require('./server/loopback').oauthListen, openUrl: url => shell.openExternal(url), restart: () => { app.relaunch(); quitting = true; app.exit(0); } } });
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
