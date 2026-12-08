const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronUpdater', {
  isElectron: true,
  getState: () => ipcRenderer.invoke('app-updater:get-state'),
  checkForUpdates: () => ipcRenderer.invoke('app-updater:check'),
  downloadAndInstall: () =>
    ipcRenderer.invoke('app-updater:download-and-install'),
  quitAndInstall: () => ipcRenderer.invoke('app-updater:quit-and-install'),
  onStatus: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const listener = (_event, state) => {
      callback(state);
    };
    ipcRenderer.on('app-updater:status', listener);
    return () => {
      ipcRenderer.removeListener('app-updater:status', listener);
    };
  },
});
