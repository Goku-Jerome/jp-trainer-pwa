import type { RepoUpdateSettings, VocabItem } from '../types/curriculum.ts';

export const DEFAULT_GITHUB_REPO = 'Goku-Jerome/jp-trainer-pwa';
export const DEFAULT_GITHUB_BRANCH = 'main';
export const AUTO_UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;

export const DEFAULT_REPO_UPDATE_SETTINGS: RepoUpdateSettings = {
  enabled: true,
  repo: DEFAULT_GITHUB_REPO,
  branch: DEFAULT_GITHUB_BRANCH,
  lastCheckedAt: null,
  lastUpdatedAt: null,
  lastKnownCommitSha: null,
  deckShas: {},
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function normalizeRepoUpdateSettings(raw: unknown): RepoUpdateSettings {
  if (!isRecord(raw)) {
    return { ...DEFAULT_REPO_UPDATE_SETTINGS, deckShas: {} };
  }

  const deckShas: Record<string, string> = {};
  if (isRecord(raw.deckShas)) {
    for (const [key, val] of Object.entries(raw.deckShas)) {
      if (typeof val === 'string' && val.length > 0) {
        deckShas[key] = val;
      }
    }
  }

  return {
    enabled:
      typeof raw.enabled === 'boolean'
        ? raw.enabled
        : DEFAULT_REPO_UPDATE_SETTINGS.enabled,
    repo:
      typeof raw.repo === 'string' && raw.repo.trim()
        ? raw.repo.trim()
        : DEFAULT_REPO_UPDATE_SETTINGS.repo,
    branch:
      typeof raw.branch === 'string' && raw.branch.trim()
        ? raw.branch.trim()
        : DEFAULT_REPO_UPDATE_SETTINGS.branch,
    lastCheckedAt:
      typeof raw.lastCheckedAt === 'string' ? raw.lastCheckedAt : null,
    lastUpdatedAt:
      typeof raw.lastUpdatedAt === 'string' ? raw.lastUpdatedAt : null,
    lastKnownCommitSha:
      typeof raw.lastKnownCommitSha === 'string' &&
      raw.lastKnownCommitSha.length > 0
        ? raw.lastKnownCommitSha
        : null,
    deckShas,
  };
}

export function parseRepoSlug(
  raw: string,
): { owner: string; repo: string } | null {
  const cleaned = raw.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  if (!cleaned) return null;

  const urlMatch = cleaned.match(
    /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i,
  );
  if (urlMatch) {
    return { owner: urlMatch[1], repo: urlMatch[2] };
  }

  const slugMatch = cleaned.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (slugMatch) {
    return { owner: slugMatch[1], repo: slugMatch[2] };
  }

  return null;
}

export function compareSemver(remote: string, local: string): number {
  const parse = (v: string): [number, number, number] => {
    const match = v.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/i);
    if (!match) return [0, 0, 0];
    return [
      Number.parseInt(match[1], 10),
      Number.parseInt(match[2], 10),
      Number.parseInt(match[3], 10),
    ];
  };

  const [rMaj, rMin, rPat] = parse(remote);
  const [lMaj, lMin, lPat] = parse(local);
  if (rMaj !== lMaj) return rMaj - lMaj;
  if (rMin !== lMin) return rMin - lMin;
  return rPat - lPat;
}

export async function computeGitBlobSha(bytes: Uint8Array): Promise<string> {
  const header = new TextEncoder().encode(`blob ${bytes.byteLength}\0`);
  const combined = new Uint8Array(header.byteLength + bytes.byteLength);
  combined.set(header, 0);
  combined.set(bytes, header.byteLength);

  const digest = await crypto.subtle.digest('SHA-1', combined);
  const hashBytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < hashBytes.length; i += 1) {
    hex += hashBytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function validateVocabDeck(data: unknown): VocabItem[] | null {
  if (!Array.isArray(data) || data.length === 0) {
    return null;
  }

  for (const entry of data) {
    if (!isRecord(entry)) return null;
    if (
      typeof entry.id !== 'string' ||
      !entry.id.trim() ||
      typeof entry.kanji !== 'string' ||
      !entry.kanji.trim() ||
      typeof entry.reading !== 'string' ||
      !entry.reading.trim() ||
      typeof entry.meaning !== 'string' ||
      !entry.meaning.trim() ||
      (entry.jlpt !== 'N5' && entry.jlpt !== 'N4' && entry.jlpt !== 'N3') ||
      !Array.isArray(entry.segments)
    ) {
      return null;
    }
  }

  return data as VocabItem[];
}

interface GitHubContentEntry {
  name?: string;
  type?: string;
  sha?: string;
  download_url?: string | null;
}

export interface AppUpdateCheckResult {
  status: 'update-available' | 'up-to-date' | 'offline' | 'error';
  hasAppUpdate: boolean;
  currentVersion: string;
  remoteVersion: string | null;
  remoteCommitSha: string | null;
  remoteCommitMessage: string | null;
  updateUrl: string;
  message: string;
  nextCommitSha: string | null;
}

export interface RepoUpdateCheckResult {
  status: 'updated' | 'up-to-date' | 'offline' | 'error';
  updatedDecks: string[];
  checkedFiles: number;
  remoteAppVersion: string | null;
  hasAppUpdate: boolean;
  appUpdate?: AppUpdateCheckResult;
  message: string;
  nextSettings: RepoUpdateSettings;
}

export async function checkAppCodeUpdate(options: {
  repoUpdate: RepoUpdateSettings;
  currentAppVersion: string;
  buildCommitSha?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<AppUpdateCheckResult> {
  const {
    repoUpdate,
    currentAppVersion,
    buildCommitSha,
    timeoutMs = 6000,
    fetchImpl = fetch,
  } = options;

  const parsedRepo = parseRepoSlug(repoUpdate.repo);
  const branch = repoUpdate.branch.trim() || DEFAULT_GITHUB_BRANCH;
  const fallbackRepoUrl = parsedRepo
    ? `https://github.com/${parsedRepo.owner}/${parsedRepo.repo}/releases`
    : 'https://github.com/Goku-Jerome/jp-trainer-pwa/releases';

  if (!parsedRepo) {
    return {
      status: 'error',
      hasAppUpdate: false,
      currentVersion: currentAppVersion,
      remoteVersion: null,
      remoteCommitSha: null,
      remoteCommitMessage: null,
      updateUrl: fallbackRepoUrl,
      message: 'Invalid GitHub repository format. Use owner/repo.',
      nextCommitSha: repoUpdate.lastKnownCommitSha ?? null,
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      status: 'offline',
      hasAppUpdate: false,
      currentVersion: currentAppVersion,
      remoteVersion: null,
      remoteCommitSha: null,
      remoteCommitMessage: null,
      updateUrl: fallbackRepoUrl,
      message: 'Offline — unable to check for app updates.',
      nextCommitSha: repoUpdate.lastKnownCommitSha ?? null,
    };
  }

  const { owner, repo } = parsedRepo;
  const pkgUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/package.json`;
  const commitUrl = `https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(branch)}`;

  const [pkgSettled, commitSettled] = await Promise.allSettled([
    fetchWithTimeout(pkgUrl, timeoutMs, fetchImpl),
    fetchWithTimeout(commitUrl, timeoutMs, fetchImpl, {
      Accept: 'application/vnd.github+json',
    }),
  ]);

  if (
    pkgSettled.status === 'rejected' &&
    commitSettled.status === 'rejected'
  ) {
    return {
      status: 'offline',
      hasAppUpdate: false,
      currentVersion: currentAppVersion,
      remoteVersion: null,
      remoteCommitSha: null,
      remoteCommitMessage: null,
      updateUrl: fallbackRepoUrl,
      message: 'Could not reach GitHub — check your connection.',
      nextCommitSha: repoUpdate.lastKnownCommitSha ?? null,
    };
  }

  let remoteVersion: string | null = null;
  if (pkgSettled.status === 'fulfilled' && pkgSettled.value.ok) {
    try {
      const pkg = (await pkgSettled.value.json()) as { version?: unknown };
      if (typeof pkg.version === 'string' && pkg.version.trim()) {
        remoteVersion = pkg.version.trim();
      }
    } catch {
      // Ignore malformed package.json
    }
  }

  let remoteCommitSha: string | null = null;
  let remoteCommitMessage: string | null = null;
  let commitRateLimited = false;

  if (commitSettled.status === 'fulfilled') {
    const commitRes = commitSettled.value;
    if (commitRes.status === 403) {
      commitRateLimited = true;
    } else if (commitRes.ok) {
      try {
        const data = (await commitRes.json()) as {
          sha?: unknown;
          commit?: { message?: unknown };
        };
        if (typeof data.sha === 'string' && data.sha.trim()) {
          remoteCommitSha = data.sha.trim();
        }
        if (typeof data.commit?.message === 'string') {
          remoteCommitMessage = data.commit.message.split(/\r?\n/)[0].trim();
        }
      } catch {
        // Ignore malformed commit response
      }
    }
  }

  if (!remoteVersion && !remoteCommitSha) {
    return {
      status: 'error',
      hasAppUpdate: false,
      currentVersion: currentAppVersion,
      remoteVersion: null,
      remoteCommitSha: null,
      remoteCommitMessage: null,
      updateUrl: fallbackRepoUrl,
      message: commitRateLimited
        ? 'GitHub API rate limit reached — please try again later.'
        : 'Could not read version info from GitHub.',
      nextCommitSha: repoUpdate.lastKnownCommitSha ?? null,
    };
  }

  const hasVersionUpdate = Boolean(
    remoteVersion && compareSemver(remoteVersion, currentAppVersion) > 0,
  );
  const baselineCommit = buildCommitSha || repoUpdate.lastKnownCommitSha || null;
  const hasCommitUpdate = Boolean(
    remoteCommitSha && baselineCommit && remoteCommitSha !== baselineCommit,
  );
  const hasAppUpdate = hasVersionUpdate || hasCommitUpdate;

  let updateUrl = fallbackRepoUrl;
  if (hasAppUpdate) {
    try {
      const latestReleaseUrl = `https://api.github.com/repos/${owner}/${repo}/releases/latest`;
      const relRes = await fetchWithTimeout(latestReleaseUrl, 2500, fetchImpl, {
        Accept: 'application/vnd.github+json',
      });
      if (relRes.ok) {
        const rel = (await relRes.json()) as { html_url?: unknown };
        if (typeof rel.html_url === 'string' && rel.html_url.trim()) {
          updateUrl = rel.html_url.trim();
        }
      }
    } catch {
      // Fallback to /releases
    }
  }

  const nextCommitSha =
    repoUpdate.lastKnownCommitSha ?? remoteCommitSha ?? null;

  let message: string;
  if (hasVersionUpdate && remoteVersion) {
    message = `Update available: v${remoteVersion} (installed v${currentAppVersion}).`;
  } else if (hasCommitUpdate && remoteCommitSha) {
    const shortSha = remoteCommitSha.slice(0, 7);
    message = `Newer update on ${branch} (${shortSha})${remoteCommitMessage ? `: ${remoteCommitMessage}` : ''}`;
  } else {
    message = `App is up to date (v${currentAppVersion}).`;
  }

  return {
    status: hasAppUpdate ? 'update-available' : 'up-to-date',
    hasAppUpdate,
    currentVersion: currentAppVersion,
    remoteVersion,
    remoteCommitSha,
    remoteCommitMessage,
    updateUrl,
    message,
    nextCommitSha,
  };
}

export async function applyAppUpdate(): Promise<
  'electron-install' | 'sw-reload' | 'unsupported-dev'
> {
  if (
    typeof window !== 'undefined' &&
    window.electronUpdater?.downloadAndInstall
  ) {
    await window.electronUpdater.downloadAndInstall();
    return 'electron-install';
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update();
        if (!reg.waiting && reg.installing) {
          const installing = reg.installing;
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 2500);
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed') {
                clearTimeout(timer);
                resolve();
              }
            });
          });
        }
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          window.location.reload();
          return 'sw-reload';
        }
      }
    } catch {
      // Fall through to unsupported-dev
    }
  }

  return 'unsupported-dev';
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  headers?: Record<string, string>,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function checkAndApplyRepoUpdates(options: {
  repoUpdate: RepoUpdateSettings;
  currentAppVersion: string;
  resolveBundledDeckUrl: (filename: string) => string;
  getCachedDeckSha: (deckId: string) => Promise<string | null>;
  saveCachedDeck: (record: {
    deckId: string;
    filename: string;
    sha: string;
    items: VocabItem[];
    updatedAt: string;
  }) => Promise<void>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<RepoUpdateCheckResult> {
  const {
    repoUpdate,
    currentAppVersion,
    resolveBundledDeckUrl,
    getCachedDeckSha,
    saveCachedDeck,
    timeoutMs = 8000,
    fetchImpl = fetch,
  } = options;

  const parsedRepo = parseRepoSlug(repoUpdate.repo);
  const branch = repoUpdate.branch.trim() || DEFAULT_GITHUB_BRANCH;

  if (!parsedRepo) {
    return {
      status: 'error',
      updatedDecks: [],
      checkedFiles: 0,
      remoteAppVersion: null,
      hasAppUpdate: false,
      message: 'Invalid GitHub repository format. Use owner/repo.',
      nextSettings: repoUpdate,
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      status: 'offline',
      updatedDecks: [],
      checkedFiles: 0,
      remoteAppVersion: null,
      hasAppUpdate: false,
      message: 'Offline — using locally saved vocabulary.',
      nextSettings: repoUpdate,
    };
  }

  const { owner, repo } = parsedRepo;
  const contentsUrl = `https://api.github.com/repos/${owner}/${repo}/contents/public/data?ref=${encodeURIComponent(branch)}`;

  let contentsRes: Response;
  try {
    contentsRes = await fetchWithTimeout(contentsUrl, timeoutMs, fetchImpl, {
      Accept: 'application/vnd.github+json',
    });
  } catch {
    return {
      status: 'offline',
      updatedDecks: [],
      checkedFiles: 0,
      remoteAppVersion: null,
      hasAppUpdate: false,
      message: 'Could not reach GitHub — using local vocabulary.',
      nextSettings: repoUpdate,
    };
  }

  if (contentsRes.status === 403) {
    return {
      status: 'error',
      updatedDecks: [],
      checkedFiles: 0,
      remoteAppVersion: null,
      hasAppUpdate: false,
      message: 'GitHub API rate limit reached — please try again later.',
      nextSettings: repoUpdate,
    };
  }

  if (!contentsRes.ok) {
    return {
      status: 'error',
      updatedDecks: [],
      checkedFiles: 0,
      remoteAppVersion: null,
      hasAppUpdate: false,
      message: `GitHub check failed (HTTP ${contentsRes.status}).`,
      nextSettings: repoUpdate,
    };
  }

  let entries: unknown;
  try {
    entries = await contentsRes.json();
  } catch {
    return {
      status: 'error',
      updatedDecks: [],
      checkedFiles: 0,
      remoteAppVersion: null,
      hasAppUpdate: false,
      message: 'Invalid response from GitHub contents API.',
      nextSettings: repoUpdate,
    };
  }

  if (!Array.isArray(entries)) {
    return {
      status: 'error',
      updatedDecks: [],
      checkedFiles: 0,
      remoteAppVersion: null,
      hasAppUpdate: false,
      message: 'Unexpected response format from GitHub contents API.',
      nextSettings: repoUpdate,
    };
  }

  const jsonFiles = (entries as GitHubContentEntry[]).filter(
    (entry) =>
      entry.type === 'file' &&
      typeof entry.name === 'string' &&
      entry.name.endsWith('.json') &&
      entry.name !== 'manifest.json' &&
      typeof entry.sha === 'string' &&
      entry.sha.length > 0,
  );

  const nowIso = new Date().toISOString();
  const nextDeckShas: Record<string, string> = { ...repoUpdate.deckShas };
  const updatedDecks: string[] = [];
  let invalidFiles = 0;

  for (const file of jsonFiles) {
    const filename = file.name!;
    const remoteSha = file.sha!;
    const deckId = filename.replace(/\.json$/i, '');

    let localSha =
      (await getCachedDeckSha(deckId)) ?? repoUpdate.deckShas[filename] ?? null;

    if (!localSha) {
      try {
        const localUrl = resolveBundledDeckUrl(filename);
        const localRes = await fetchWithTimeout(localUrl, 3000, fetchImpl);
        if (localRes.ok) {
          const bytes = new Uint8Array(await localRes.arrayBuffer());
          localSha = await computeGitBlobSha(bytes);
        }
      } catch {
        // Bundled file missing or unreadable (e.g. new deck added on GitHub)
      }
    }

    if (localSha && localSha === remoteSha) {
      nextDeckShas[filename] = remoteSha;
      continue;
    }

    const downloadUrl =
      file.download_url ||
      `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/public/data/${encodeURIComponent(filename)}`;

    try {
      const fileRes = await fetchWithTimeout(downloadUrl, timeoutMs, fetchImpl);
      if (!fileRes.ok) {
        invalidFiles += 1;
        continue;
      }
      const parsed: unknown = await fileRes.json();
      const validated = validateVocabDeck(parsed);
      if (!validated) {
        invalidFiles += 1;
        continue;
      }

      await saveCachedDeck({
        deckId,
        filename,
        sha: remoteSha,
        items: validated,
        updatedAt: nowIso,
      });
      nextDeckShas[filename] = remoteSha;
      updatedDecks.push(filename);
    } catch {
      invalidFiles += 1;
    }
  }

  const appUpdate = await checkAppCodeUpdate({
    repoUpdate,
    currentAppVersion,
    timeoutMs: Math.min(timeoutMs, 4000),
    fetchImpl,
  });

  const remoteAppVersion = appUpdate.remoteVersion;
  const hasAppUpdate = appUpdate.hasAppUpdate;

  const nextSettings: RepoUpdateSettings = {
    ...repoUpdate,
    repo: `${owner}/${repo}`,
    branch,
    lastCheckedAt: nowIso,
    lastUpdatedAt:
      updatedDecks.length > 0 ? nowIso : repoUpdate.lastUpdatedAt,
    lastKnownCommitSha:
      appUpdate.nextCommitSha ?? repoUpdate.lastKnownCommitSha ?? null,
    deckShas: nextDeckShas,
  };

  if (updatedDecks.length > 0) {
    return {
      status: 'updated',
      updatedDecks,
      checkedFiles: jsonFiles.length,
      remoteAppVersion,
      hasAppUpdate,
      appUpdate,
      message: `Updated ${updatedDecks.join(', ')} from GitHub.`,
      nextSettings,
    };
  }

  if (invalidFiles > 0) {
    return {
      status: 'error',
      updatedDecks,
      checkedFiles: jsonFiles.length,
      remoteAppVersion,
      hasAppUpdate,
      appUpdate,
      message: `Checked ${jsonFiles.length} decks, but ${invalidFiles} failed validation.`,
      nextSettings,
    };
  }

  return {
    status: 'up-to-date',
    updatedDecks: [],
    checkedFiles: jsonFiles.length,
    remoteAppVersion,
    hasAppUpdate,
    appUpdate,
    message: `All ${jsonFiles.length} vocabulary decks are up to date.`,
    nextSettings,
  };
}
