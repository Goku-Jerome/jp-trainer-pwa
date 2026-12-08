import { getTravelRelevance } from './relevanceScorer.ts';
import type {
  AdaptiveEvent,
  AdaptiveProfile,
  JlptLevel,
  SessionQueueItem,
  VocabItem,
} from '../types/curriculum';

export const JLPT_LEVELS: readonly JlptLevel[] = ['N5', 'N4', 'N3'];
export const FAST_TRACK_THRESHOLD = 4;
export const QUICK_RESPONSE_MS = 4500;
export const STEP_DOWN_STRUGGLE_THRESHOLD = 2;
export const SNEAK_IN_INTERVAL = 5;
export const CURATED_CADENCE = 3;

export function isCuratedItem(item: VocabItem): boolean {
  return item.id.includes('_travel_');
}

function stableItemHash(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function orderLevelPoolWithCuratedBoost(
  items: readonly VocabItem[],
): VocabItem[] {
  const curated: VocabItem[] = [];
  const practical: VocabItem[] = [];
  const everyday: VocabItem[] = [];
  const niche: VocabItem[] = [];

  for (const item of items) {
    const { tier } = getTravelRelevance(item);
    if (tier === 4) {
      curated.push(item);
    } else if (tier === 3) {
      practical.push(item);
    } else if (tier === 2) {
      everyday.push(item);
    } else {
      niche.push(item);
    }
  }

  const byHash = (a: VocabItem, b: VocabItem) =>
    stableItemHash(a.id) - stableItemHash(b.id) || a.id.localeCompare(b.id);

  practical.sort(byHash);
  everyday.sort(byHash);
  niche.sort(byHash);

  // Prioritize travel/conversation words over everyday, leaving hyper-specific niche words last
  const nonCurated: VocabItem[] = [];
  let pIdx = 0;
  let eIdx = 0;
  while (pIdx < practical.length && eIdx < everyday.length) {
    nonCurated.push(practical[pIdx]);
    pIdx += 1;
    if (pIdx < practical.length) {
      nonCurated.push(practical[pIdx]);
      pIdx += 1;
    }
    nonCurated.push(everyday[eIdx]);
    eIdx += 1;
  }
  while (pIdx < practical.length) {
    nonCurated.push(practical[pIdx]);
    pIdx += 1;
  }
  while (eIdx < everyday.length) {
    nonCurated.push(everyday[eIdx]);
    eIdx += 1;
  }
  nonCurated.push(...niche);

  const result: VocabItem[] = [];
  let cIdx = 0;
  let gIdx = 0;
  const generalPerCycle = Math.max(1, CURATED_CADENCE - 1);

  while (cIdx < curated.length && gIdx < nonCurated.length) {
    result.push(curated[cIdx]);
    cIdx += 1;
    for (let k = 0; k < generalPerCycle && gIdx < nonCurated.length; k += 1) {
      result.push(nonCurated[gIdx]);
      gIdx += 1;
    }
  }

  while (cIdx < curated.length) {
    result.push(curated[cIdx]);
    cIdx += 1;
  }
  while (gIdx < nonCurated.length) {
    result.push(nonCurated[gIdx]);
    gIdx += 1;
  }

  return result;
}

function orderByLevelRanks(
  items: readonly VocabItem[],
  levelOrder: readonly JlptLevel[],
): VocabItem[] {
  const ordered: VocabItem[] = [];
  for (const level of levelOrder) {
    const bucket = items.filter((item) => item.jlpt === level);
    if (bucket.length > 0) {
      ordered.push(...orderLevelPoolWithCuratedBoost(bucket));
    }
  }
  return ordered;
}

export const DEFAULT_ADAPTIVE_PROFILE: AdaptiveProfile = {
  enabled: true,
  currentLevel: 'N5',
  consecutiveEasy: 0,
  consecutiveStruggle: 0,
  skippedItemIds: [],
  reviewsSinceSneakIn: 0,
  fastTrackCount: 0,
  lastEvent: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isJlptLevel(value: unknown): value is JlptLevel {
  return value === 'N5' || value === 'N4' || value === 'N3';
}

function normalizeAdaptiveEvent(raw: unknown): AdaptiveEvent | null {
  if (!isRecord(raw)) return null;
  const { type, fromLevel, toLevel, skippedCount, at } = raw;
  if (
    (type === 'fast-track' ||
      type === 'level-up' ||
      type === 'step-down' ||
      type === 'sneak-in-missed') &&
    isJlptLevel(fromLevel) &&
    isJlptLevel(toLevel) &&
    typeof skippedCount === 'number' &&
    Number.isFinite(skippedCount) &&
    typeof at === 'string'
  ) {
    return {
      type,
      fromLevel,
      toLevel,
      skippedCount: Math.max(0, Math.round(skippedCount)),
      at,
    };
  }
  return null;
}

export function normalizeAdaptiveProfile(raw: unknown): AdaptiveProfile {
  if (!isRecord(raw)) {
    return { ...DEFAULT_ADAPTIVE_PROFILE, skippedItemIds: [] };
  }

  const skippedRaw = Array.isArray(raw.skippedItemIds)
    ? raw.skippedItemIds.filter((id): id is string => typeof id === 'string')
    : [];
  const skippedItemIds = Array.from(new Set(skippedRaw));

  return {
    enabled:
      typeof raw.enabled === 'boolean'
        ? raw.enabled
        : DEFAULT_ADAPTIVE_PROFILE.enabled,
    currentLevel: isJlptLevel(raw.currentLevel)
      ? raw.currentLevel
      : DEFAULT_ADAPTIVE_PROFILE.currentLevel,
    consecutiveEasy:
      typeof raw.consecutiveEasy === 'number' &&
      Number.isFinite(raw.consecutiveEasy) &&
      raw.consecutiveEasy >= 0
        ? Math.round(raw.consecutiveEasy)
        : 0,
    consecutiveStruggle:
      typeof raw.consecutiveStruggle === 'number' &&
      Number.isFinite(raw.consecutiveStruggle) &&
      raw.consecutiveStruggle >= 0
        ? Math.round(raw.consecutiveStruggle)
        : 0,
    skippedItemIds,
    reviewsSinceSneakIn:
      typeof raw.reviewsSinceSneakIn === 'number' &&
      Number.isFinite(raw.reviewsSinceSneakIn) &&
      raw.reviewsSinceSneakIn >= 0
        ? Math.round(raw.reviewsSinceSneakIn)
        : 0,
    fastTrackCount:
      typeof raw.fastTrackCount === 'number' &&
      Number.isFinite(raw.fastTrackCount) &&
      raw.fastTrackCount >= 0
        ? Math.round(raw.fastTrackCount)
        : 0,
    lastEvent: normalizeAdaptiveEvent(raw.lastEvent),
  };
}

export interface CardStateLike {
  itemId: string;
  due: Date;
}

export interface ReviewLogLike {
  itemId: string;
  reviewedAt: Date;
}

export interface LevelProgressStat {
  total: number;
  learned: number;
  skipped: number;
  remaining: number;
}

export interface AdaptiveSummary {
  dueCount: number;
  newCount: number;
  newStudiedToday: number;
  dailyNewCards: number;
  remainingNewQuota: number;
  unseenTotal: number;
  learnedCount: number;
  totalCount: number;
  skippedCount: number;
  queue: SessionQueueItem[];
  levelStats: Record<JlptLevel, LevelProgressStat>;
}

export function buildAdaptiveSummary(
  allItems: VocabItem[],
  cardStates: readonly CardStateLike[],
  reviewLogs: readonly ReviewLogLike[],
  dailyNewCards: number,
  adaptive: AdaptiveProfile,
  now: Date = new Date(),
): AdaptiveSummary {
  const stateByItemId = new Map<string, CardStateLike>();
  for (const state of cardStates) {
    stateByItemId.set(state.itemId, state);
  }

  const allItemIds = new Set(allItems.map((item) => item.id));
  const earliestReviewByItem = new Map<string, number>();
  for (const log of reviewLogs) {
    if (!allItemIds.has(log.itemId)) continue;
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

  const normalizedDailyLimit = Math.max(0, Math.round(dailyNewCards));
  const remainingNewQuota = Math.max(0, normalizedDailyLimit - newStudiedToday);

  const dueCards: VocabItem[] = [];
  const unseenCards: VocabItem[] = [];

  for (const item of allItems) {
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

  const levelIdx = JLPT_LEVELS.indexOf(adaptive.currentLevel);
  const explicitSkippedSet = new Set(adaptive.skippedItemIds);

  const skippedUnseenRaw: VocabItem[] = [];
  const activeUnseenRaw: VocabItem[] = [];
  const skippedIdSet = new Set<string>();

  if (adaptive.enabled) {
    for (const item of unseenCards) {
      const itemLevelIdx = JLPT_LEVELS.indexOf(item.jlpt);
      if (explicitSkippedSet.has(item.id) || itemLevelIdx < levelIdx) {
        skippedUnseenRaw.push(item);
        skippedIdSet.add(item.id);
      } else {
        activeUnseenRaw.push(item);
      }
    }
  } else {
    activeUnseenRaw.push(...unseenCards);
  }

  const levelOrder: JlptLevel[] = adaptive.enabled
    ? [
        adaptive.currentLevel,
        ...JLPT_LEVELS.filter((lvl) => JLPT_LEVELS.indexOf(lvl) > levelIdx),
      ]
    : [...JLPT_LEVELS];
  const activePool = orderByLevelRanks(activeUnseenRaw, levelOrder);

  const skippedCurated = skippedUnseenRaw.filter(isCuratedItem);
  const skippedGeneral = skippedUnseenRaw
    .filter((item) => !isCuratedItem(item))
    .sort(
      (a, b) =>
        stableItemHash(a.id) - stableItemHash(b.id) || a.id.localeCompare(b.id),
    );

  const totalSkippedCount = skippedUnseenRaw.length;
  const newEntries: SessionQueueItem[] = [];

  if (!adaptive.enabled) {
    for (const item of activePool.slice(0, remainingNewQuota)) {
      newEntries.push({ item, isDue: false, isSneakIn: false });
    }
  } else {
    let sinceSneak = adaptive.reviewsSinceSneakIn;
    let placedActive = 0;
    let sneakCount = 0;

    const pickNextSneakIn = (): VocabItem | undefined => {
      const wantCurated = sneakCount % CURATED_CADENCE === 0;
      let picked: VocabItem | undefined;
      if (wantCurated && skippedCurated.length > 0) {
        const idx =
          (adaptive.fastTrackCount * 3 + stateByItemId.size + sneakCount) %
          skippedCurated.length;
        [picked] = skippedCurated.splice(idx, 1);
      } else if (skippedGeneral.length > 0) {
        const idx =
          (adaptive.fastTrackCount * 3 + stateByItemId.size + sneakCount) %
          skippedGeneral.length;
        [picked] = skippedGeneral.splice(idx, 1);
      } else if (skippedCurated.length > 0) {
        const idx =
          (adaptive.fastTrackCount * 3 + stateByItemId.size + sneakCount) %
          skippedCurated.length;
        [picked] = skippedCurated.splice(idx, 1);
      }
      if (picked) {
        sneakCount += 1;
      }
      return picked;
    };

    while (newEntries.length < remainingNewQuota) {
      const hasSkipped =
        skippedCurated.length > 0 || skippedGeneral.length > 0;
      if (
        hasSkipped &&
        sinceSneak >= SNEAK_IN_INTERVAL &&
        (placedActive >= 1 ||
          remainingNewQuota === 1 ||
          activePool.length === 0)
      ) {
        const picked = pickNextSneakIn();
        if (picked) {
          newEntries.push({ item: picked, isDue: false, isSneakIn: true });
          sinceSneak = 0;
        }
      } else if (activePool.length > 0) {
        const next = activePool.shift()!;
        newEntries.push({ item: next, isDue: false, isSneakIn: false });
        sinceSneak += 1;
        placedActive += 1;
      } else if (hasSkipped) {
        const picked = pickNextSneakIn();
        if (!picked) break;
        newEntries.push({ item: picked, isDue: false, isSneakIn: true });
        sinceSneak = 0;
      } else {
        break;
      }
    }
  }

  const levelStats: Record<JlptLevel, LevelProgressStat> = {
    N5: { total: 0, learned: 0, skipped: 0, remaining: 0 },
    N4: { total: 0, learned: 0, skipped: 0, remaining: 0 },
    N3: { total: 0, learned: 0, skipped: 0, remaining: 0 },
  };

  for (const item of allItems) {
    const stat = levelStats[item.jlpt];
    stat.total += 1;
    if (stateByItemId.has(item.id)) {
      stat.learned += 1;
    } else if (skippedIdSet.has(item.id)) {
      stat.skipped += 1;
    } else {
      stat.remaining += 1;
    }
  }

  return {
    dueCount: dueCards.length,
    newCount: newEntries.length,
    newStudiedToday,
    dailyNewCards: normalizedDailyLimit,
    remainingNewQuota,
    unseenTotal: unseenCards.length,
    learnedCount: stateByItemId.size,
    totalCount: allItems.length,
    skippedCount: totalSkippedCount,
    queue: [
      ...dueCards.map((item) => ({ item, isDue: true, isSneakIn: false })),
      ...newEntries,
    ],
    levelStats,
  };
}

export interface AdaptiveReviewInput {
  item: VocabItem;
  rating: 1 | 2 | 3 | 4;
  firstTry: boolean;
  isSneakIn: boolean;
  responseTimeMs?: number;
}

export interface AdaptiveEvaluationResult {
  nextProfile: AdaptiveProfile;
  event: AdaptiveEvent | null;
  shouldSwapQueueToLevel: JlptLevel | null;
}

export function evaluateReviewForAdaptive(
  profile: AdaptiveProfile,
  review: AdaptiveReviewInput,
  allItems: VocabItem[],
  learnedItemIds: ReadonlySet<string>,
  now: Date = new Date(),
): AdaptiveEvaluationResult {
  const nextLearned = new Set(learnedItemIds);
  nextLearned.add(review.item.id);

  let skippedItemIds = profile.skippedItemIds.filter(
    (id) => id !== review.item.id,
  );

  if (!profile.enabled) {
    return {
      nextProfile: {
        ...profile,
        skippedItemIds,
      },
      event: null,
      shouldSwapQueueToLevel: null,
    };
  }

  let currentLevel = profile.currentLevel;
  let consecutiveEasy = profile.consecutiveEasy;
  let consecutiveStruggle = profile.consecutiveStruggle;
  let reviewsSinceSneakIn = review.isSneakIn
    ? 0
    : profile.reviewsSinceSneakIn + 1;
  let fastTrackCount = profile.fastTrackCount;
  let event: AdaptiveEvent | null = null;
  let shouldSwapQueueToLevel: JlptLevel | null = null;

  const isMiss = review.rating === 1 || !review.firstTry;

  const tryStepDown = (missedSneakInLevel?: JlptLevel): void => {
    if (
      consecutiveStruggle >= STEP_DOWN_STRUGGLE_THRESHOLD &&
      currentLevel !== 'N5'
    ) {
      const prevLevel: JlptLevel = currentLevel === 'N3' ? 'N4' : 'N5';
      const hasPrevUnseen = allItems.some(
        (item) => item.jlpt === prevLevel && !nextLearned.has(item.id),
      );
      if (hasPrevUnseen) {
        const prevIds = new Set(
          allItems
            .filter((item) => item.jlpt === prevLevel)
            .map((item) => item.id),
        );
        skippedItemIds = skippedItemIds.filter((id) => !prevIds.has(id));
        const fromLevel = currentLevel;
        currentLevel = prevLevel;
        consecutiveEasy = 0;
        consecutiveStruggle = 0;
        event = {
          type: 'step-down',
          fromLevel,
          toLevel: prevLevel,
          skippedCount: 0,
          at: now.toISOString(),
        };
        shouldSwapQueueToLevel = prevLevel;
        return;
      }
    }

    if (missedSneakInLevel) {
      event = {
        type: 'sneak-in-missed',
        fromLevel: missedSneakInLevel,
        toLevel: currentLevel,
        skippedCount: skippedItemIds.length,
        at: now.toISOString(),
      };
    }
  };

  if (review.isSneakIn) {
    if (isMiss) {
      consecutiveEasy = 0;
      consecutiveStruggle += 1;
      tryStepDown(review.item.jlpt);
    } else {
      consecutiveStruggle = 0;
    }
  } else if (review.item.jlpt === currentLevel) {
    if (isMiss) {
      consecutiveEasy = 0;
      consecutiveStruggle += 1;
    } else if (review.rating === 4) {
      consecutiveEasy += 2;
      consecutiveStruggle = 0;
    } else if (
      review.rating === 3 &&
      (review.responseTimeMs ?? QUICK_RESPONSE_MS + 1) <= QUICK_RESPONSE_MS
    ) {
      consecutiveEasy += 1;
      consecutiveStruggle = 0;
    } else {
      consecutiveStruggle = 0;
    }

    if (consecutiveEasy >= FAST_TRACK_THRESHOLD && currentLevel !== 'N3') {
      const fromLevel = currentLevel;
      const nextLevel: JlptLevel = currentLevel === 'N5' ? 'N4' : 'N3';
      const newlySkipped = allItems
        .filter(
          (item) => item.jlpt === fromLevel && !nextLearned.has(item.id),
        )
        .map((item) => item.id);

      skippedItemIds = Array.from(new Set([...skippedItemIds, ...newlySkipped]));
      currentLevel = nextLevel;
      consecutiveEasy = 0;
      consecutiveStruggle = 0;
      fastTrackCount += 1;
      reviewsSinceSneakIn = 0;
      event = {
        type: 'fast-track',
        fromLevel,
        toLevel: nextLevel,
        skippedCount: newlySkipped.length,
        at: now.toISOString(),
      };
      shouldSwapQueueToLevel = nextLevel;
    } else if (
      currentLevel !== 'N3' &&
      allItems.every(
        (item) => item.jlpt !== currentLevel || nextLearned.has(item.id),
      )
    ) {
      const fromLevel = currentLevel;
      const nextLevel: JlptLevel = currentLevel === 'N5' ? 'N4' : 'N3';
      currentLevel = nextLevel;
      consecutiveEasy = 0;
      consecutiveStruggle = 0;
      event = {
        type: 'level-up',
        fromLevel,
        toLevel: nextLevel,
        skippedCount: skippedItemIds.length,
        at: now.toISOString(),
      };
      shouldSwapQueueToLevel = nextLevel;
    } else {
      tryStepDown();
    }
  }

  return {
    nextProfile: {
      ...profile,
      currentLevel,
      consecutiveEasy,
      consecutiveStruggle,
      skippedItemIds,
      reviewsSinceSneakIn,
      fastTrackCount,
      lastEvent: event ?? profile.lastEvent,
    },
    event,
    shouldSwapQueueToLevel,
  };
}

export function adaptRemainingSessionQueue<
  T extends {
    item: VocabItem;
    isDue: boolean;
    isSneakIn: boolean;
    isRequeued: boolean;
  },
>(
  remaining: readonly T[],
  targetLevel: JlptLevel,
  allItems: VocabItem[],
  learnedItemIds: ReadonlySet<string>,
  makeEntry: (queueItem: SessionQueueItem, idx: number) => T,
): T[] {
  const kept: T[] = [];
  const usedIds = new Set<string>();
  let slotsToReplace = 0;

  for (const entry of remaining) {
    if (entry.isDue || entry.isRequeued) {
      kept.push(entry);
      usedIds.add(entry.item.id);
    } else {
      slotsToReplace += 1;
    }
  }

  if (slotsToReplace === 0) {
    return [...kept];
  }

  const targetIdx = JLPT_LEVELS.indexOf(targetLevel);
  const levelOrder: JlptLevel[] = [
    targetLevel,
    ...JLPT_LEVELS.filter((lvl) => JLPT_LEVELS.indexOf(lvl) > targetIdx),
    ...JLPT_LEVELS.filter((lvl) => JLPT_LEVELS.indexOf(lvl) < targetIdx).reverse(),
  ];

  const remainingUnseen = allItems.filter(
    (item) => !learnedItemIds.has(item.id) && !usedIds.has(item.id),
  );
  const candidates = orderByLevelRanks(remainingUnseen, levelOrder);

  const replacements = candidates
    .slice(0, slotsToReplace)
    .map((item, idx) =>
      makeEntry({ item, isDue: false, isSneakIn: false }, idx),
    );

  return [...kept, ...replacements];
}

export function setManualAdaptiveLevel(
  profile: AdaptiveProfile,
  targetLevel: JlptLevel,
  allItems: VocabItem[],
  learnedItemIds: ReadonlySet<string>,
): AdaptiveProfile {
  const targetIdx = JLPT_LEVELS.indexOf(targetLevel);
  const skippedItemIds = allItems
    .filter(
      (item) =>
        JLPT_LEVELS.indexOf(item.jlpt) < targetIdx &&
        !learnedItemIds.has(item.id),
    )
    .map((item) => item.id);

  return {
    ...profile,
    currentLevel: targetLevel,
    consecutiveEasy: 0,
    consecutiveStruggle: 0,
    skippedItemIds,
    reviewsSinceSneakIn: 0,
    lastEvent: null,
  };
}
