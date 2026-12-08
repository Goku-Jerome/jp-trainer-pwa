/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

type ElectronUpdaterPhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error';

interface ElectronUpdaterStatus {
  isPackaged: boolean;
  currentVersion: string;
  phase: ElectronUpdaterPhase;
  version: string | null;
  progress: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
  message: string;
}

interface ElectronUpdaterBridge {
  isElectron: boolean;
  getState: () => Promise<ElectronUpdaterStatus>;
  checkForUpdates: () => Promise<ElectronUpdaterStatus>;
  downloadAndInstall: () => Promise<ElectronUpdaterStatus>;
  quitAndInstall: () => Promise<ElectronUpdaterStatus>;
  onStatus: (callback: (status: ElectronUpdaterStatus) => void) => () => void;
}

interface Window {
  electronUpdater?: ElectronUpdaterBridge;
}
