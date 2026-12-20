import { app, BrowserWindow, Menu, nativeImage, session, shell, Tray } from 'electron';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { localToken } from '../fsx.js';
import { BridgeServerHandle, startBridgeServer } from '../gateway/server.js';
import { defaultSettingsPath, initSettings, loadSettings } from '../settings.js';

const smoke = process.argv.includes('--smoke');
const iconPath = fileURLToPath(new URL('../../assets/icon.png', import.meta.url));

interface DesktopBridge {
  handle: BridgeServerHandle;
  url: string;
}

let bridge: DesktopBridge | null = null;
let window: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let shuttingDown = false;

async function ensureBridge(): Promise<DesktopBridge> {
  if (bridge !== null) return bridge;
  const settingsPath = defaultSettingsPath();
  if (!existsSync(settingsPath)) initSettings(settingsPath);
  const settings = loadSettings(settingsPath);
  const token = localToken(settingsPath);
  const handle = await startBridgeServer(settingsPath, settings, token);
  bridge = { handle, url: `http://${handle.listen}/ui#${token}` };
  return bridge;
}

async function showWindow(): Promise<void> {
  if (window !== null) {
    window.show();
    window.focus();
    return;
  }
  const active = await ensureBridge();
  const created = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 880,
    minHeight: 620,
    show: false,
    backgroundColor: '#000000',
    title: 'codex-bridge',
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  window = created;
  created.on('closed', () => {
    window = null;
  });
  created.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    created.hide();
  });
  created.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  await created.loadURL(active.url);
  if (smoke) {
    const title = await created.webContents.executeJavaScript('document.title');
    let presets = 0;
    for (let attempt = 0; attempt < 25 && presets <= 1; attempt += 1) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 100));
      presets = Number(await created.webContents.executeJavaScript("document.getElementById('provider-preset').options.length"));
    }
    if (presets <= 1) throw new Error('UI did not initialize provider presets');
    console.log(`desktop smoke ok: ${String(title)} presets=${presets}`);
    app.quit();
    return;
  }
  created.show();
}

function createTray(): void {
  const image = nativeImage.createFromPath(iconPath);
  tray = new Tray(image.resize({ width: process.platform === 'darwin' ? 18 : 16, height: process.platform === 'darwin' ? 18 : 16 }));
  tray.setToolTip('codex-bridge');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: 'Open codex-bridge',
        click: () => {
          void showWindow();
        }
      },
      { type: 'separator' },
      {
        label: 'Stop bridge and quit',
        click: () => {
          quitting = true;
          app.quit();
        }
      }
    ])
  );
  tray.on('click', () => {
    void showWindow();
  });
}

app.on('before-quit', (event) => {
  if (bridge === null || shuttingDown) return;
  event.preventDefault();
  shuttingDown = true;
  const handle = bridge.handle;
  bridge = null;
  void handle.close().finally(() => app.exit(0));
});

app.on('window-all-closed', () => undefined);

app.on('activate', () => {
  void showWindow();
});

if (!smoke && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    void showWindow();
  });
  void app
    .whenReady()
    .then(async () => {
      if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
      session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      if (!smoke) createTray();
      await showWindow();
    })
    .catch((error: unknown) => {
      console.error(error);
      app.quit();
    });
}
