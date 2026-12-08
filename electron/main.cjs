const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('node:path');
const { autoUpdater } = require('electron-updater');

let mainWindow = null;
let autoInstallOnDownloaded = false;

let updaterState = {
  isPackaged: app.isPackaged,
  currentVersion: app.getVersion(),
  phase: 'idle',
  version: null,
  progress: 0,
  transferred: 0,
  total: 0,
  bytesPerSecond: 0,
  message: `App v${app.getVersion()}`,
};

function emitState(patch = {}) {
  updaterState = {
    ...updaterState,
    ...patch,
    isPackaged: app.isPackaged,
    currentVersion: app.getVersion(),
  };

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app-updater:status', updaterState);
  }
}

function configureAutoUpdater() {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    emitState({
      phase: 'checking',
      progress: 0,
      message: 'Checking GitHub Releases for updates…',
    });
  });

  autoUpdater.on('update-available', (info) => {
    emitState({
      phase: 'available',
      version: info && info.version ? info.version : null,
      progress: 0,
      message: `Update v${info && info.version ? info.version : 'new'} is available.`,
    });
  });

  autoUpdater.on('update-not-available', () => {
    autoInstallOnDownloaded = false;
    emitState({
      phase: 'not-available',
      version: null,
      progress: 0,
      message: `App is up to date (v${app.getVersion()}).`,
    });
  });

  autoUpdater.on('download-progress', (progressObj) => {
    const percent = Math.max(
      0,
      Math.min(100, Math.round(progressObj.percent || 0)),
    );
    emitState({
      phase: 'downloading',
      progress: percent,
      transferred: progressObj.transferred || 0,
      total: progressObj.total || 0,
      bytesPerSecond: progressObj.bytesPerSecond || 0,
      message: `Downloading update… ${percent}%`,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    const nextVersion = info && info.version ? info.version : updaterState.version;
    emitState({
      phase: autoInstallOnDownloaded ? 'installing' : 'downloaded',
      version: nextVersion,
      progress: 100,
      message: autoInstallOnDownloaded
        ? `Installing v${nextVersion || ''} and restarting…`
        : `Update v${nextVersion || ''} ready to install.`,
    });

    if (autoInstallOnDownloaded) {
      autoInstallOnDownloaded = false;
      setTimeout(() => {
        autoUpdater.quitAndInstall(false, true);
      }, 600);
    }
  });

  autoUpdater.on('error', (err) => {
    autoInstallOnDownloaded = false;
    emitState({
      phase: 'error',
      message:
        err && err.message ? err.message : 'App update failed.',
    });
  });
}

function registerIpcHandlers() {
  ipcMain.handle('app-updater:get-state', () => {
    return {
      ...updaterState,
      isPackaged: app.isPackaged,
      currentVersion: app.getVersion(),
    };
  });

  ipcMain.handle('app-updater:check', async () => {
    if (!app.isPackaged) {
      emitState({
        phase: 'not-available',
        version: null,
        message: `Running unpackaged Electron dev build (v${app.getVersion()}). Native binary updates run in packaged releases.`,
      });
      return updaterState;
    }

    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      emitState({
        phase: 'error',
        message:
          err && err.message ? err.message : 'Unable to check for updates.',
      });
    }
    return updaterState;
  });

  ipcMain.handle('app-updater:download-and-install', async () => {
    if (!app.isPackaged) {
      emitState({
        phase: 'error',
        message:
          'Internal install requires a packaged Electron build (run npm run dist:win or dist:mac).',
      });
      return updaterState;
    }

    if (updaterState.phase === 'downloaded') {
      emitState({
        phase: 'installing',
        progress: 100,
        message: `Installing v${updaterState.version || ''} and restarting…`,
      });
      setTimeout(() => {
        autoUpdater.quitAndInstall(false, true);
      }, 300);
      return updaterState;
    }

    autoInstallOnDownloaded = true;
    emitState({
      phase: 'downloading',
      progress: 0,
      message: 'Starting update download…',
    });

    try {
      await autoUpdater.downloadUpdate();
    } catch (err) {
      autoInstallOnDownloaded = false;
      emitState({
        phase: 'error',
        message:
          err && err.message ? err.message : 'Failed to download update.',
      });
    }
    return updaterState;
  });

  ipcMain.handle('app-updater:quit-and-install', () => {
    if (!app.isPackaged) {
      return updaterState;
    }
    emitState({
      phase: 'installing',
      progress: 100,
      message: `Installing v${updaterState.version || ''} and restarting…`,
    });
    setTimeout(() => {
      autoUpdater.quitAndInstall(false, true);
    }, 300);
    return updaterState;
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1024,
    height: 760,
    minWidth: 420,
    minHeight: 600,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  configureAutoUpdater();
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
