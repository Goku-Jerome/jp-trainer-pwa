import type { CardStateRecord, ReviewLogRecord } from '../db/database';
import type { DeckInfo, VocabItem } from '../types/curriculum';

export const AVAILABLE_DECKS: DeckInfo[] = [
  {
    id: 'n5_travel',
    title: 'JLPT N5: Travel & Essentials',
    subtitle: 'Stations, tickets, dining & everyday survival',
    jlpt: 'N5',
    dataPath: '/data/n5_travel.json',
  },
];

const deckCache = new Map<string, VocabItem[]>();

export async function loadDeck(deckId: string): Promise<VocabItem[]> {
  const cached = deckCache.get(deckId);
  if (cached) {
    return cached;
  }

  const deck = AVAILABLE_DECKS.find((d) => d.id === deckId);
  if (!deck) {
    throw new Error(`Unknown deck: ${deckId}`);
  }

  const response = await fetch(deck.dataPath);
  if (!response.ok) {
    throw new Error(`Failed to load deck ${deckId} (${response.status})`);
  }

  const items = (await response.json()) as VocabItem[];
  deckCache.set(deckId, items);
  return items;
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
  const distractors = shuffleArray(
    pool.filter((item) => item.id !== target.id),
  ).slice(0, 3);

  const rawOptions: MultipleChoiceOption[] = [target, ...distractors].map(
    (item) => ({
      id: item.id,
      label: direction === 'jp-to-en' ? item.meaning : item.kanji,
      isCorrect: item.id === target.id,
    }),
  );

  return shuffleArray(rawOptions);
}
