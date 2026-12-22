import { useEffect, useState } from 'react';
import Dexie, { liveQuery, type Table } from 'dexie';
import type { Card } from 'ts-fsrs';
import {
  DEFAULT_ADAPTIVE_PROFILE,
  normalizeAdaptiveProfile,
} from '../engine/adaptiveEngine';
import { normalizeDailyCohort } from '../engine/masteryEngine';
import {
  DEFAULT_REPO_UPDATE_SETTINGS,
  normalizeRepoUpdateSettings,
} from '../services/repoUpdater';
import type {
  AdaptiveProfile,
  DailyCohort,
  FuriganaMode,
  JlptLevel,
  RepoUpdateSettings,
  VocabItem,
} from '../types/curriculum';

export interface CardStateRecord {
  itemId: string;
  deckId: string;
  due: Date;
  fsrsCard: Card;
  stars?: number;
  introducedDate?: string;
  lastReviewedAt?: Date;
}

export interface ReviewLogRecord {
  id?: number;
  itemId: string;
  rating: 1 | 2 | 3 | 4;
  reviewedAt: Date;
}

export interface CachedDeckRecord {
  deckId: string;
  filename: string;
  sha: string;
  items: VocabItem[];
  updatedAt: string;
}

export interface CompletedConversationRecord {
  id?: number;
  scenarioId: string;
  mode: 'live' | 'branching' | 'guided' | 'samples';
  jlpt?: JlptLevel;
  title: string;
  turnsCount: number;
  mistakeChoices?: number;
  completedAt: Date;
}

export interface CompletedLessonRecord {
  id?: number;
  lessonId: string;
  topicId: string;
  title: string;
  jlpt: JlptLevel;
  source: 'ollama' | 'precomputed';
  model?: string;
  turnsCount: number;
  completedAt: Date;
}

export interface UserSettings {
  id: 'user';
  showFurigana: FuriganaMode;
  dailyNewCards: number;
  autoPlayAudio: boolean;
  useBrowserTts: boolean;
  speechRate: number;
  adaptive: AdaptiveProfile;
  dailyCohort: DailyCohort | null;
  repoUpdate: RepoUpdateSettings;
  ollamaUrl: string;
  ollamaModel: string;
}

export const DEFAULT_SETTINGS: UserSettings = {
  id: 'user',
  showFurigana: 'always',
  dailyNewCards: 15,
  autoPlayAudio: true,
  useBrowserTts: true,
  speechRate: 1.0,
  adaptive: DEFAULT_ADAPTIVE_PROFILE,
  dailyCohort: null,
  repoUpdate: DEFAULT_REPO_UPDATE_SETTINGS,
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: '',
};

class TrainerDatabase extends Dexie {
  cardStates!: Table<CardStateRecord, string>;
  reviewLogs!: Table<ReviewLogRecord, number>;
  settings!: Table<UserSettings, string>;
  cachedDecks!: Table<CachedDeckRecord, string>;
  completedConversations!: Table<CompletedConversationRecord, number>;
  completedLessons!: Table<CompletedLessonRecord, number>;

  constructor() {
    super('jp-trainer-db');
    this.version(1).stores({
      cardStates: 'itemId, deckId, due',
      reviewLogs: '++id, itemId, reviewedAt',
      settings: 'id',
    });
    this.version(2).stores({
      cardStates: 'itemId, deckId, due',
      reviewLogs: '++id, itemId, reviewedAt',
      settings: 'id',
      cachedDecks: 'deckId',
    });
    this.version(3).stores({
      cardStates: 'itemId, deckId, due',
      reviewLogs: '++id, itemId, reviewedAt',
      settings: 'id',
      cachedDecks: 'deckId',
      completedConversations: '++id, scenarioId, mode, completedAt',
      completedLessons: '++id, lessonId, topicId, jlpt, completedAt',
    });
  }
}

export const db = new TrainerDatabase();

async function readOrCreateUserSettings(): Promise<UserSettings> {
  const existing = await db.settings.get('user');
  if (existing) {
    return {
      ...DEFAULT_SETTINGS,
      ...existing,
      adaptive: normalizeAdaptiveProfile(existing.adaptive),
      dailyCohort: normalizeDailyCohort(existing.dailyCohort),
      repoUpdate: normalizeRepoUpdateSettings(existing.repoUpdate),
      id: 'user',
    };
  }
  await db.settings.put(DEFAULT_SETTINGS);
  return DEFAULT_SETTINGS;
}

export async function ensureUserSettings(): Promise<UserSettings> {
  return db.transaction('rw', db.settings, readOrCreateUserSettings);
}

export async function updateUserSettings(
  patch: Partial<Omit<UserSettings, 'id'>>,
): Promise<UserSettings> {
  return db.transaction('rw', db.settings, async () => {
    const current = await readOrCreateUserSettings();
    const next: UserSettings = { ...current, ...patch, id: 'user' };
    await db.settings.put(next);
    return next;
  });
}

export async function recordCompletedConversation(
  entry: Omit<CompletedConversationRecord, 'id' | 'completedAt'> & {
    completedAt?: Date;
  },
): Promise<number> {
  return db.completedConversations.add({
    ...entry,
    completedAt: entry.completedAt ?? new Date(),
  });
}

export async function recordCompletedLesson(
  entry: Omit<CompletedLessonRecord, 'id' | 'completedAt'> & {
    completedAt?: Date;
  },
): Promise<number> {
  return db.completedLessons.add({
    ...entry,
    completedAt: entry.completedAt ?? new Date(),
  });
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore storage persistence errors on unsupported browsers
  }
  return false;
}

export function useDexieLiveQueryState<T>(
  querier: () => Promise<T> | T,
  deps: readonly unknown[],
  initialValue: T,
): { data: T; isLoaded: boolean } {
  const [state, setState] = useState<{ data: T; isLoaded: boolean }>({
    data: initialValue,
    isLoaded: false,
  });

  useEffect(() => {
    const subscription = liveQuery(querier).subscribe({
      next: (result) => setState({ data: result, isLoaded: true }),
      error: () => {
        // Keep last known state if an unexpected IndexedDB read error occurs
      },
    });
    return () => subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return state;
}

export function useDexieLiveQuery<T>(
  querier: () => Promise<T> | T,
  deps: readonly unknown[],
  initialValue: T,
): T {
  return useDexieLiveQueryState(querier, deps, initialValue).data;
}
