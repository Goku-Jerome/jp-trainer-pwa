import { db, type CardStateRecord, type ReviewLogRecord } from '../db/database';
import type { DeckInfo, VocabItem } from '../types/curriculum';

export const AVAILABLE_DECKS: DeckInfo[] = [
  {
    id: 'n5_travel',
    title: 'JLPT N5: Travel & Essentials',
    subtitle: 'Stations, tickets, dining & everyday survival',
    jlpt: 'N5',
    dataPath: 'data/n5_travel.json',
  },
  {
    id: 'n4_travel',
    title: 'JLPT N4: Everyday Travel',
    subtitle: 'Reservations, transit delays, shopping & errands',
    jlpt: 'N4',
    dataPath: 'data/n4_travel.json',
  },
  {
    id: 'n3_travel',
    title: 'JLPT N3: Fluent Situations',
    subtitle: 'Refunds, policies, itineraries & cultural nuances',
    jlpt: 'N3',
    dataPath: 'data/n3_travel.json',
  },
];

const deckCache = new Map<string, VocabItem[]>();
const deckListeners = new Set<() => void>();

export function resolveBundledAssetUrl(relativePath: string): string {
  const base =
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || './';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${relativePath.replace(/^\/+/, '')}`;
}

export function invalidateDeckCache(): void {
  deckCache.clear();
  for (const listener of deckListeners) {
    listener();
  }
}

export function subscribeDeckChanges(listener: () => void): () => void {
  deckListeners.add(listener);
  return () => {
    deckListeners.delete(listener);
  };
}

export async function loadDeck(deckId: string): Promise<VocabItem[]> {
  const cached = deckCache.get(deckId);
  if (cached) {
    return cached;
  }

  try {
    const dbCached = await db.cachedDecks.get(deckId);
    if (dbCached && dbCached.items.length > 0) {
      deckCache.set(deckId, dbCached.items);
      return dbCached.items;
    }
  } catch {
    // Fall back to bundled deck if IndexedDB read is unavailable
  }

  const deck = AVAILABLE_DECKS.find((d) => d.id === deckId);
  if (!deck) {
    throw new Error(`Unknown deck: ${deckId}`);
  }

  const response = await fetch(resolveBundledAssetUrl(deck.dataPath));
  if (!response.ok) {
    throw new Error(`Failed to load deck ${deckId} (${response.status})`);
  }

  const items = (await response.json()) as VocabItem[];
  deckCache.set(deckId, items);
  return items;
}

export async function loadAllDecks(): Promise<VocabItem[]> {
  const knownIds = new Set(AVAILABLE_DECKS.map((d) => d.id));
  const decks = await Promise.all(
    AVAILABLE_DECKS.map((deck) => loadDeck(deck.id)),
  );
  const combined = decks.flat();

  try {
    const allCached = await db.cachedDecks.toArray();
    for (const extra of allCached) {
      if (!knownIds.has(extra.deckId) && extra.items.length > 0) {
        deckCache.set(extra.deckId, extra.items);
        combined.push(...extra.items);
      }
    }
  } catch {
    // Ignore optional extra cached deck scan failure
  }

  return combined;
}

export interface DeckSummary {
  dueCount: number;
  newCount: number;
  learnedCount: number;
  totalCount: number;
  queue: VocabItem[];
}

export function getDeckSummary(
  deckId: string,
  items: VocabItem[],
  cardStates: CardStateRecord[],
  reviewLogs: ReviewLogRecord[],
  dailyNewCards: number,
  now: Date = new Date(),
): DeckSummary {
  const deckStates = cardStates.filter((c) => c.deckId === deckId);
  const stateByItemId = new Map<string, CardStateRecord>();
  for (const state of deckStates) {
    stateByItemId.set(state.itemId, state);
  }

  const deckItemIds = new Set(items.map((item) => item.id));
  const earliestReviewByItem = new Map<string, number>();
  for (const log of reviewLogs) {
    if (!deckItemIds.has(log.itemId)) continue;
    const ts = new Date(log.reviewedAt).getTime();
    const prev = earliestReviewByItem.get(log.itemId);
    if (prev === undefined || ts < prev) {
      earliestReviewByItem.set(log.itemId, ts);
    }
  }

  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfTodayMs = startOfToday.getTime();

  let newStudiedToday = 0;
  for (const firstTs of earliestReviewByItem.values()) {
    if (firstTs >= startOfTodayMs) {
      newStudiedToday += 1;
    }
  }

  const remainingNewQuota = Math.max(0, dailyNewCards - newStudiedToday);

  const dueCards: VocabItem[] = [];
  const unseenCards: VocabItem[] = [];

  for (const item of items) {
    const state = stateByItemId.get(item.id);
    if (!state) {
      unseenCards.push(item);
    } else if (new Date(state.due).getTime() <= now.getTime()) {
      dueCards.push(item);
    }
  }

  dueCards.sort((a, b) => {
    const aDue = new Date(stateByItemId.get(a.id)!.due).getTime();
    const bDue = new Date(stateByItemId.get(b.id)!.due).getTime();
    return aDue - bDue;
  });

  const newCards = unseenCards.slice(0, remainingNewQuota);

  return {
    dueCount: dueCards.length,
    newCount: newCards.length,
    learnedCount: stateByItemId.size,
    totalCount: items.length,
    queue: [...dueCards, ...newCards],
  };
}

export interface MultipleChoiceOption {
  id: string;
  label: string;
  isCorrect: boolean;
}

function shuffleArray<T>(input: T[]): T[] {
  const arr = [...input];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function buildMultipleChoiceOptions(
  target: VocabItem,
  pool: VocabItem[],
  direction: 'jp-to-en' | 'en-to-jp' = 'jp-to-en',
): MultipleChoiceOption[] {
  const labelFor = (item: VocabItem) =>
    direction === 'jp-to-en' ? item.meaning : item.kanji;

  const targetLabel = labelFor(target);
  const usedLabels = new Set<string>([targetLabel]);
  const distractors: VocabItem[] = [];

  const sameLevel = shuffleArray(
    pool.filter((item) => item.id !== target.id && item.jlpt === target.jlpt),
  );
  const otherLevels = shuffleArray(
    pool.filter((item) => item.id !== target.id && item.jlpt !== target.jlpt),
  );

  for (const candidate of [...sameLevel, ...otherLevels]) {
    if (distractors.length >= 3) break;
    const label = labelFor(candidate);
    if (usedLabels.has(label)) continue;
    usedLabels.add(label);
    distractors.push(candidate);
  }

  const rawOptions: MultipleChoiceOption[] = [target, ...distractors].map(
    (item) => ({
      id: item.id,
      label: labelFor(item),
      isCorrect: item.id === target.id,
    }),
  );

  return shuffleArray(rawOptions);
}

export async function getRecentlyStudiedItems(
  limit: number = 12,
): Promise<VocabItem[]> {
  const [logs, decks] = await Promise.all([
    db.reviewLogs.orderBy('reviewedAt').reverse().limit(300).toArray(),
    Promise.all(
      AVAILABLE_DECKS.map((deck) => loadDeck(deck.id).catch(() => [] as VocabItem[])),
    ),
  ]);

  const allItems = decks.flat();
  const byId = new Map<string, VocabItem>();
  for (const item of allItems) {
    byId.set(item.id, item);
  }

  const seenIds = new Set<string>();
  const recent: VocabItem[] = [];

  for (const log of logs) {
    if (seenIds.has(log.itemId)) continue;
    const item = byId.get(log.itemId);
    if (!item) continue;
    seenIds.add(log.itemId);
    recent.push(item);
    if (recent.length >= limit) {
      return recent;
    }
  }

  if (recent.length === 0) {
    return allItems.slice(0, limit);
  }

  return recent;
}
