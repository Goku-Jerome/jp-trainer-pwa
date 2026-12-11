import { useCallback, useEffect, useRef, useState } from 'react';
import {
  db,
  DEFAULT_SETTINGS,
  ensureUserSettings,
  updateUserSettings,
  useDexieLiveQueryState,
} from '../db/database';
import {
  invalidateDeckCache,
  resolveBundledAssetUrl,
} from '../engine/sessionManager';
import {
  applyAppUpdate,
  AUTO_UPDATE_INTERVAL_MS,
  checkAndApplyRepoUpdates,
  checkAppCodeUpdate,
  DEFAULT_REPO_UPDATE_SETTINGS,
  parseRepoSlug,
  type AppUpdateCheckResult,
  type RepoUpdateCheckResult,
} from '../services/repoUpdater';
import type { RepoUpdateSettings } from '../types/curriculum';

export interface UpdateBannerInfo {
  text: string;
  hasAppUpdate: boolean;
  remoteAppVersion: string | null;
  updateUrl: string;
}

export interface AutoUpdateState {
  appVersion: string;
  isElectron: boolean;
  electronStatus: ElectronUpdaterStatus | null;
  isInstallingApp: boolean;
  installProgress: number | null;
  installMessage: string | null;
  repoUpdate: RepoUpdateSettings;
  isChecking: boolean;
  isCheckingData: boolean;
  isCheckingApp: boolean;
  lastResult: RepoUpdateCheckResult | null;
  appUpdateResult: AppUpdateCheckResult | null;
  updateBanner: UpdateBannerInfo | null;
  cachedDeckCount: number;
  dismissBanner: () => void;
  checkNow: (silent?: boolean) => Promise<RepoUpdateCheckResult>;
  checkAppNow: (silent?: boolean) => Promise<AppUpdateCheckResult>;
  triggerAppUpdate: () => Promise<void>;
  resetCachedDecks: () => Promise<void>;
}

function getFallbackReleasesUrl(repo: string): string {
  const parsed = parseRepoSlug(repo);
  if (!parsed) {
    return 'https://github.com/Goku-Jerome/jp-trainer-pwa/releases';
  }
  return `https://github.com/${parsed.owner}/${parsed.repo}/releases`;
}

export function useAutoUpdate(): AutoUpdateState {
  const appVersion =
    typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.1.0';
  const isElectron =
    typeof window !== 'undefined' && Boolean(window.electronUpdater?.isElectron);

  const { data: settings, isLoaded: isSettingsLoaded } =
    useDexieLiveQueryState(
      () => db.settings.get('user'),
      [],
      DEFAULT_SETTINGS,
    );
  const { data: cachedDecks } = useDexieLiveQueryState(
    () => db.cachedDecks.toArray(),
    [],
    [],
  );

  const repoUpdate = settings?.repoUpdate ?? DEFAULT_REPO_UPDATE_SETTINGS;

  const [isCheckingData, setIsCheckingData] = useState(false);
  const [isCheckingApp, setIsCheckingApp] = useState(false);
  const [lastResult, setLastResult] = useState<RepoUpdateCheckResult | null>(
    null,
  );
  const [appUpdateResult, setAppUpdateResult] =
    useState<AppUpdateCheckResult | null>(null);
  const [updateBanner, setUpdateBanner] = useState<UpdateBannerInfo | null>(
    null,
  );
  const [electronStatus, setElectronStatus] =
    useState<ElectronUpdaterStatus | null>(null);
  const [installMessage, setInstallMessage] = useState<string | null>(null);

  const checkingDataRef = useRef(false);
  const checkingAppRef = useRef(false);
  const didAutoCheckRef = useRef(false);

  useEffect(() => {
    const bridge =
      typeof window !== 'undefined' ? window.electronUpdater : undefined;
    if (!bridge) return;

    let mounted = true;
    void bridge
      .getState()
      .then((initial) => {
        if (mounted) {
          setElectronStatus(initial);
        }
      })
      .catch(() => {});

    const unsubscribe = bridge.onStatus((status) => {
      setElectronStatus(status);
      if (status.phase === 'error') {
        setInstallMessage(status.message);
      } else if (
        status.phase === 'downloading' ||
        status.phase === 'downloaded' ||
        status.phase === 'installing'
      ) {
        setInstallMessage(status.message);
      }
      if (status.phase === 'available' || status.phase === 'downloaded') {
        const releaseUrl = getFallbackReleasesUrl(repoUpdate.repo);
        setAppUpdateResult({
          status: 'update-available',
          hasAppUpdate: true,
          currentVersion: status.currentVersion,
          remoteVersion: status.version,
          remoteCommitSha: null,
          remoteCommitMessage: null,
          updateUrl: releaseUrl,
          message: status.message,
          nextCommitSha: repoUpdate.lastKnownCommitSha ?? null,
        });
        setUpdateBanner({
          text: status.message,
          hasAppUpdate: true,
          remoteAppVersion: status.version,
          updateUrl: releaseUrl,
        });
      }
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [repoUpdate.lastKnownCommitSha, repoUpdate.repo]);

  const checkNow = useCallback(
    async (silent: boolean = false): Promise<RepoUpdateCheckResult> => {
      if (checkingDataRef.current) {
        return (
          lastResult ?? {
            status: 'up-to-date',
            updatedDecks: [],
            checkedFiles: 0,
            remoteAppVersion: null,
            hasAppUpdate: false,
            message: 'Update check already in progress.',
            nextSettings: repoUpdate,
          }
        );
      }

      checkingDataRef.current = true;
      setIsCheckingData(true);

      try {
        const latestSettings = await ensureUserSettings();
        const currentRepoUpdate =
          latestSettings.repoUpdate ?? DEFAULT_REPO_UPDATE_SETTINGS;

        const bridge =
          typeof window !== 'undefined' ? window.electronUpdater : undefined;
        let isPackagedElectron = false;
        if (bridge) {
          try {
            const bridgeState = await bridge.getState();
            isPackagedElectron = bridgeState.isPackaged;
          } catch {
            isPackagedElectron = false;
          }
        }

        const result = await checkAndApplyRepoUpdates({
          repoUpdate: currentRepoUpdate,
          currentAppVersion: appVersion,
          resolveBundledDeckUrl: (filename) =>
            resolveBundledAssetUrl(`data/${filename}`),
          getCachedDeckSha: async (deckId) => {
            const rec = await db.cachedDecks.get(deckId);
            return rec?.sha ?? null;
          },
          saveCachedDeck: async (record) => {
            await db.cachedDecks.put(record);
          },
          skipAppUpdateCheck: isPackagedElectron,
        });

        if (result.status === 'updated' || result.status === 'up-to-date') {
          await updateUserSettings({ repoUpdate: result.nextSettings });
        }

        if (result.appUpdate) {
          setAppUpdateResult(result.appUpdate);
        }

        const updateUrl =
          result.appUpdate?.updateUrl ??
          getFallbackReleasesUrl(result.nextSettings.repo);

        if (result.updatedDecks.length > 0) {
          invalidateDeckCache();
          setUpdateBanner({
            text: `Updated vocabulary from GitHub (${result.updatedDecks.join(', ')})`,
            hasAppUpdate: result.hasAppUpdate,
            remoteAppVersion: result.remoteAppVersion,
            updateUrl,
          });
        } else if (result.hasAppUpdate && result.appUpdate) {
          setUpdateBanner({
            text: result.appUpdate.message,
            hasAppUpdate: true,
            remoteAppVersion: result.appUpdate.remoteVersion,
            updateUrl,
          });
        }

        if (
          !silent ||
          result.status === 'updated' ||
          result.status === 'up-to-date'
        ) {
          setLastResult(result);
        }

        return result;
      } finally {
        checkingDataRef.current = false;
        setIsCheckingData(false);
      }
    },
    [appVersion, lastResult, repoUpdate],
  );

  const checkAppNow = useCallback(
    async (silent: boolean = false): Promise<AppUpdateCheckResult> => {
      if (checkingAppRef.current) {
        return (
          appUpdateResult ?? {
            status: 'up-to-date',
            hasAppUpdate: false,
            currentVersion: appVersion,
            remoteVersion: null,
            remoteCommitSha: null,
            remoteCommitMessage: null,
            updateUrl: getFallbackReleasesUrl(repoUpdate.repo),
            message: 'App update check already in progress.',
            nextCommitSha: repoUpdate.lastKnownCommitSha ?? null,
          }
        );
      }

      checkingAppRef.current = true;
      setIsCheckingApp(true);
      setInstallMessage(null);

      try {
        const latestSettings = await ensureUserSettings();
        const currentRepoUpdate =
          latestSettings.repoUpdate ?? DEFAULT_REPO_UPDATE_SETTINGS;

        // When running as a packaged Electron release, query GitHub Releases directly via electron-updater
        const bridge =
          typeof window !== 'undefined' ? window.electronUpdater : undefined;
        if (bridge) {
          const currentBridgeState = await bridge.getState();
          if (currentBridgeState.isPackaged) {
            const checked = await bridge.checkForUpdates();
            setElectronStatus(checked);
            const hasUpdate =
              checked.phase === 'available' || checked.phase === 'downloaded';
            const mapped: AppUpdateCheckResult = {
              status:
                checked.phase === 'error'
                  ? 'error'
                  : hasUpdate
                    ? 'update-available'
                    : 'up-to-date',
              hasAppUpdate: hasUpdate,
              currentVersion: checked.currentVersion,
              remoteVersion: checked.version,
              remoteCommitSha: null,
              remoteCommitMessage: null,
              updateUrl: getFallbackReleasesUrl(currentRepoUpdate.repo),
              message: checked.message,
              nextCommitSha: currentRepoUpdate.lastKnownCommitSha ?? null,
            };
            setAppUpdateResult(mapped);
            if (hasUpdate) {
              setUpdateBanner({
                text: checked.message,
                hasAppUpdate: true,
                remoteAppVersion: checked.version,
                updateUrl: mapped.updateUrl,
              });
            }
            return mapped;
          }
        }

        const result = await checkAppCodeUpdate({
          repoUpdate: currentRepoUpdate,
          currentAppVersion: appVersion,
        });

        if (
          result.status === 'up-to-date' ||
          result.status === 'update-available'
        ) {
          await updateUserSettings({
            repoUpdate: {
              ...currentRepoUpdate,
              lastCheckedAt: new Date().toISOString(),
              lastKnownCommitSha:
                result.nextCommitSha ??
                currentRepoUpdate.lastKnownCommitSha ??
                null,
            },
          });
        }

        if (
          !silent ||
          result.status === 'up-to-date' ||
          result.status === 'update-available'
        ) {
          setAppUpdateResult(result);
        }

        if (result.hasAppUpdate) {
          setUpdateBanner({
            text: result.message,
            hasAppUpdate: true,
            remoteAppVersion: result.remoteVersion,
            updateUrl: result.updateUrl,
          });
        }

        return result;
      } finally {
        checkingAppRef.current = false;
        setIsCheckingApp(false);
      }
    },
    [appUpdateResult, appVersion, repoUpdate],
  );

  const triggerAppUpdate = useCallback(async () => {
    setInstallMessage(null);
    const mode = await applyAppUpdate();
    if (mode === 'unsupported-dev') {
      setInstallMessage(
        'Internal download & install runs inside a packaged Electron desktop build (npm run dist:win or dist:mac) or a hosted PWA.',
      );
    }
  }, []);

  useEffect(() => {
    if (!isSettingsLoaded || settings === undefined || didAutoCheckRef.current) {
      return;
    }
    didAutoCheckRef.current = true;

    const current = settings.repoUpdate ?? DEFAULT_REPO_UPDATE_SETTINGS;
    if (!current.enabled) return;

    const lastTs = current.lastCheckedAt
      ? Date.parse(current.lastCheckedAt)
      : NaN;
    const isDue =
      Number.isNaN(lastTs) || Date.now() - lastTs >= AUTO_UPDATE_INTERVAL_MS;

    if (isDue) {
      void checkNow(true);
      if (isElectron) {
        void checkAppNow(true);
      }
    }
  }, [isSettingsLoaded, settings, checkNow, checkAppNow, isElectron]);

  const resetCachedDecks = useCallback(async () => {
    const latest = await ensureUserSettings();
    const currentRepoUpdate =
      latest.repoUpdate ?? DEFAULT_REPO_UPDATE_SETTINGS;
    await db.cachedDecks.clear();
    await updateUserSettings({
      repoUpdate: {
        ...currentRepoUpdate,
        lastUpdatedAt: null,
        deckShas: {},
      },
    });
    invalidateDeckCache();
    setUpdateBanner(null);
    setLastResult(null);
  }, []);

  const dismissBanner = useCallback(() => {
    setUpdateBanner(null);
  }, []);

  const isInstallingApp =
    electronStatus?.phase === 'downloading' ||
    electronStatus?.phase === 'downloaded' ||
    electronStatus?.phase === 'installing';
  const installProgress = isInstallingApp ? electronStatus.progress : null;

  return {
    appVersion,
    isElectron,
    electronStatus,
    isInstallingApp,
    installProgress,
    installMessage,
    repoUpdate,
    isChecking: isCheckingData || isCheckingApp,
    isCheckingData,
    isCheckingApp,
    lastResult,
    appUpdateResult,
    updateBanner,
    cachedDeckCount: cachedDecks.length,
    dismissBanner,
    checkNow,
    checkAppNow,
    triggerAppUpdate,
    resetCachedDecks,
  };
}
