import { normalizeAdaptiveProfile } from '../engine/adaptiveEngine';
import { normalizeDailyCohort } from '../engine/masteryEngine';
import { normalizeRepoUpdateSettings } from '../services/repoUpdater';
import {
  db,
  DEFAULT_SETTINGS,
  ensureUserSettings,
  type CardStateRecord,
  type CompletedConversationRecord,
  type CompletedLessonRecord,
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
  completedConversations?: CompletedConversationRecord[];
  completedLessons?: CompletedLessonRecord[];
}

export async function exportBackupJson(): Promise<string> {
  const [
    cardStates,
    reviewLogs,
    settings,
    completedConversations,
    completedLessons,
  ] = await Promise.all([
    db.cardStates.toArray(),
    db.reviewLogs.toArray(),
    ensureUserSettings(),
    db.completedConversations.toArray(),
    db.completedLessons.toArray(),
  ]);

  const payload: BackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    cardStates,
    reviewLogs,
    settings,
    completedConversations,
    completedLessons,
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
    useBrowserTts:
      typeof rawSettings.useBrowserTts === 'boolean'
        ? rawSettings.useBrowserTts
        : DEFAULT_SETTINGS.useBrowserTts,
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

  const hydratedConversations: CompletedConversationRecord[] = Array.isArray(
    parsed.completedConversations,
  )
    ? parsed.completedConversations
        .filter(
          (entry): entry is Record<string, unknown> =>
            isRecord(entry) &&
            typeof entry.scenarioId === 'string' &&
            typeof entry.title === 'string' &&
            (entry.mode === 'live' ||
              entry.mode === 'branching' ||
              entry.mode === 'guided' ||
              entry.mode === 'samples'),
        )
        .map((entry) => ({
          scenarioId: entry.scenarioId as string,
          mode: entry.mode as CompletedConversationRecord['mode'],
          ...(entry.jlpt === 'N5' || entry.jlpt === 'N4' || entry.jlpt === 'N3'
            ? { jlpt: entry.jlpt }
            : {}),
          title: entry.title as string,
          turnsCount:
            typeof entry.turnsCount === 'number' && Number.isFinite(entry.turnsCount)
              ? Math.max(0, Math.round(entry.turnsCount))
              : 0,
          ...(typeof entry.mistakeChoices === 'number' &&
          Number.isFinite(entry.mistakeChoices)
            ? { mistakeChoices: Math.max(0, Math.round(entry.mistakeChoices)) }
            : {}),
          completedAt:
            entry.completedAt instanceof Date
              ? entry.completedAt
              : new Date(String(entry.completedAt ?? Date.now())),
        }))
    : [];

  const hydratedLessons: CompletedLessonRecord[] = Array.isArray(
    parsed.completedLessons,
  )
    ? parsed.completedLessons
        .filter(
          (entry): entry is Record<string, unknown> =>
            isRecord(entry) &&
            typeof entry.lessonId === 'string' &&
            typeof entry.topicId === 'string' &&
            typeof entry.title === 'string' &&
            (entry.jlpt === 'N5' || entry.jlpt === 'N4' || entry.jlpt === 'N3'),
        )
        .map((entry) => ({
          lessonId: entry.lessonId as string,
          topicId: entry.topicId as string,
          title: entry.title as string,
          jlpt: entry.jlpt as CompletedLessonRecord['jlpt'],
          source: entry.source === 'precomputed' ? 'precomputed' : 'ollama',
          ...(typeof entry.model === 'string' ? { model: entry.model } : {}),
          turnsCount:
            typeof entry.turnsCount === 'number' && Number.isFinite(entry.turnsCount)
              ? Math.max(0, Math.round(entry.turnsCount))
              : 0,
          completedAt:
            entry.completedAt instanceof Date
              ? entry.completedAt
              : new Date(String(entry.completedAt ?? Date.now())),
        }))
    : [];

  await db.transaction(
    'rw',
    [
      db.cardStates,
      db.reviewLogs,
      db.settings,
      db.completedConversations,
      db.completedLessons,
    ],
    async () => {
      await db.cardStates.clear();
      await db.reviewLogs.clear();
      await db.completedConversations.clear();
      await db.completedLessons.clear();
      if (hydratedCards.length > 0) {
        await db.cardStates.bulkPut(hydratedCards);
      }
      if (hydratedLogs.length > 0) {
        await db.reviewLogs.bulkAdd(hydratedLogs);
      }
      if (hydratedConversations.length > 0) {
        await db.completedConversations.bulkAdd(hydratedConversations);
      }
      if (hydratedLessons.length > 0) {
        await db.completedLessons.bulkAdd(hydratedLessons);
      }
      await db.settings.put(nextSettings);
    },
  );

  return {
    cardsImported: hydratedCards.length,
    logsImported: hydratedLogs.length,
  };
}
