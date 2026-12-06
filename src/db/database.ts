import { useEffect, useState } from 'react';
import Dexie, { liveQuery, type Table } from 'dexie';
import type { Card } from 'ts-fsrs';
import type { FuriganaMode } from '../types/curriculum';

export interface CardStateRecord {
  itemId: string;
  deckId: string;
  due: Date;
  fsrsCard: Card;
}

export interface ReviewLogRecord {
  id?: number;
  itemId: string;
  rating: 1 | 2 | 3 | 4;
  reviewedAt: Date;
}

export interface UserSettings {
  id: 'user';
  showFurigana: FuriganaMode;
  dailyNewCards: number;
  ollamaUrl: string;
  ollamaModel: string;
}

export const DEFAULT_SETTINGS: UserSettings = {
  id: 'user',
  showFurigana: 'always',
  dailyNewCards: 15,
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: '',
};

class TrainerDatabase extends Dexie {
  cardStates!: Table<CardStateRecord, string>;
  reviewLogs!: Table<ReviewLogRecord, number>;
  settings!: Table<UserSettings, string>;

  constructor() {
    super('jp-trainer-db');
    this.version(1).stores({
      cardStates: 'itemId, deckId, due',
      reviewLogs: '++id, itemId, reviewedAt',
      settings: 'id',
    });
  }
}

export const db = new TrainerDatabase();

export async function ensureUserSettings(): Promise<UserSettings> {
  const existing = await db.settings.get('user');
  if (existing) {
    return existing;
  }
  await db.settings.put(DEFAULT_SETTINGS);
  return DEFAULT_SETTINGS;
}

export async function updateUserSettings(
  patch: Partial<Omit<UserSettings, 'id'>>,
): Promise<UserSettings> {
  const current = await ensureUserSettings();
  const next: UserSettings = { ...current, ...patch, id: 'user' };
  await db.settings.put(next);
  return next;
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

export function useDexieLiveQuery<T>(
  querier: () => Promise<T> | T,
  deps: readonly unknown[],
  initialValue: T,
): T {
  const [value, setValue] = useState<T>(initialValue);

  useEffect(() => {
    const subscription = liveQuery(querier).subscribe({
      next: (result) => setValue(result),
      error: () => {
        // Keep last known value if an unexpected IndexedDB read error occurs
      },
    });
    return () => subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return value;
}
