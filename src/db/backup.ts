import { normalizeAdaptiveProfile } from '../engine/adaptiveEngine';
import { normalizeDailyCohort } from '../engine/masteryEngine';
import { normalizeRepoUpdateSettings } from '../services/repoUpdater';
import {
  db,
  DEFAULT_SETTINGS,
  ensureUserSettings,
  type CardStateRecord,
  type ReviewLogRecord,
  type UserSettings,
} from './database';
import { hydrateFsrsCard } from './fsrs';

export interface BackupPayload {
  version: 1;
  exportedAt: string;
  cardStates: CardStateRecord[];
  reviewLogs: ReviewLogRecord[];
  settings: UserSettings;
}

export async function exportBackupJson(): Promise<string> {
  const [cardStates, reviewLogs, settings] = await Promise.all([
    db.cardStates.toArray(),
    db.reviewLogs.toArray(),
    ensureUserSettings(),
  ]);

  const payload: BackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    cardStates,
    reviewLogs,
    settings,
  };

  return JSON.stringify(payload, null, 2);
}

export async function downloadBackupFile(): Promise<void> {
  const json = await exportBackupJson();
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const dateStamp = new Date().toISOString().slice(0, 10);

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `jp-trainer-backup-${dateStamp}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export async function importBackupJson(
  rawJson: string,
): Promise<{ cardsImported: number; logsImported: number }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid JSON file.');
  }

  if (!isRecord(parsed) || parsed.version !== 1) {
    throw new Error('Unsupported or invalid backup format.');
  }

  if (!Array.isArray(parsed.cardStates) || !Array.isArray(parsed.reviewLogs)) {
    throw new Error('Backup is missing cardStates or reviewLogs arrays.');
  }

  const hydratedCards: CardStateRecord[] = parsed.cardStates.map((entry) => {
    if (!isRecord(entry) || typeof entry.itemId !== 'string' || typeof entry.deckId !== 'string') {
      throw new Error('Invalid cardState record in backup.');
    }
    const rawCard = entry.fsrsCard;
    if (!isRecord(rawCard)) {
      throw new Error('Invalid fsrsCard payload in backup.');
    }
    const fsrsCard = hydrateFsrsCard(rawCard as unknown as CardStateRecord['fsrsCard']);
    return {
      itemId: entry.itemId,
      deckId: entry.deckId,
      due: entry.due instanceof Date ? entry.due : new Date(String(entry.due)),
      fsrsCard,
      ...(typeof entry.stars === 'number' && Number.isFinite(entry.stars)
        ? { stars: Math.max(0, Math.min(3, Math.round(entry.stars))) }
        : {}),
      ...(typeof entry.introducedDate === 'string'
        ? { introducedDate: entry.introducedDate }
        : {}),
      ...(entry.lastReviewedAt
        ? {
            lastReviewedAt:
              entry.lastReviewedAt instanceof Date
                ? entry.lastReviewedAt
                : new Date(String(entry.lastReviewedAt)),
          }
        : {}),
    };
  });

  const hydratedLogs: ReviewLogRecord[] = parsed.reviewLogs.map((entry) => {
    if (!isRecord(entry) || typeof entry.itemId !== 'string') {
      throw new Error('Invalid reviewLog record in backup.');
    }
    const rating = entry.rating;
    if (rating !== 1 && rating !== 2 && rating !== 3 && rating !== 4) {
      throw new Error('Invalid review rating in backup.');
    }
    return {
      itemId: entry.itemId,
      rating,
      reviewedAt:
        entry.reviewedAt instanceof Date
          ? entry.reviewedAt
          : new Date(String(entry.reviewedAt)),
    };
  });

  const rawSettings = isRecord(parsed.settings) ? parsed.settings : {};
  const nextSettings: UserSettings = {
    id: 'user',
    showFurigana:
      rawSettings.showFurigana === 'always' ||
      rawSettings.showFurigana === 'on-error' ||
      rawSettings.showFurigana === 'never'
        ? rawSettings.showFurigana
        : DEFAULT_SETTINGS.showFurigana,
    dailyNewCards:
      typeof rawSettings.dailyNewCards === 'number' &&
      Number.isFinite(rawSettings.dailyNewCards) &&
      rawSettings.dailyNewCards >= 0
        ? Math.round(rawSettings.dailyNewCards)
        : DEFAULT_SETTINGS.dailyNewCards,
    autoPlayAudio:
      typeof rawSettings.autoPlayAudio === 'boolean'
        ? rawSettings.autoPlayAudio
        : DEFAULT_SETTINGS.autoPlayAudio,
    speechRate:
      typeof rawSettings.speechRate === 'number' &&
      Number.isFinite(rawSettings.speechRate) &&
      rawSettings.speechRate >= 0.5 &&
      rawSettings.speechRate <= 2.0
        ? rawSettings.speechRate
        : DEFAULT_SETTINGS.speechRate,
    adaptive: normalizeAdaptiveProfile(rawSettings.adaptive),
    dailyCohort: normalizeDailyCohort(rawSettings.dailyCohort),
    repoUpdate: normalizeRepoUpdateSettings(rawSettings.repoUpdate),
    ollamaUrl:
      typeof rawSettings.ollamaUrl === 'string' && rawSettings.ollamaUrl.trim()
        ? rawSettings.ollamaUrl.trim()
        : DEFAULT_SETTINGS.ollamaUrl,
    ollamaModel:
      typeof rawSettings.ollamaModel === 'string'
        ? rawSettings.ollamaModel
        : DEFAULT_SETTINGS.ollamaModel,
  };

  await db.transaction('rw', db.cardStates, db.reviewLogs, db.settings, async () => {
    await db.cardStates.clear();
    await db.reviewLogs.clear();
    if (hydratedCards.length > 0) {
      await db.cardStates.bulkPut(hydratedCards);
    }
    if (hydratedLogs.length > 0) {
      await db.reviewLogs.bulkAdd(hydratedLogs);
    }
    await db.settings.put(nextSettings);
  });

  return {
    cardsImported: hydratedCards.length,
    logsImported: hydratedLogs.length,
  };
}
