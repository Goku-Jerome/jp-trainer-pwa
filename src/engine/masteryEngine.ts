import type { Card } from 'ts-fsrs';
import {
  isCuratedItem,
  JLPT_LEVELS,
  orderLevelPoolWithCuratedBoost,
  SNEAK_IN_INTERVAL,
} from './adaptiveEngine.ts';
import { getTravelRelevance } from './relevanceScorer.ts';
import type {
  AdaptiveProfile,
  CardSource,
  DailyCohort,
  JlptLevel,
  StarChangeResult,
  VocabItem,
} from '../types/curriculum';

export const MAX_STARS = 3;
export const QUICK_MASTERY_MS = 4000;
export const BONUS_ACTIVE_CAP = 5;

export interface CardStateLikeWithStars {
  itemId: string;
  due: Date;
  stars?: number;
  introducedDate?: string;
  lastReviewedAt?: Date;
  fsrsCard?: Pick<Card, 'reps' | 'lapses'>;
}

export function getLocalDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizeDailyCohort(raw: unknown): DailyCohort | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(obj.date)) {
    return null;
  }
  if (!Array.isArray(obj.itemIds)) return null;
  const itemIds = Array.from(
    new Set(obj.itemIds.filter((id): id is string => typeof id === 'string')),
  );
  return { date: obj.date, itemIds };
}

export function getCardStars(
  state: CardStateLikeWithStars | undefined,
): number {
  if (!state) return 0;
  if (typeof state.stars === 'number' && Number.isFinite(state.stars)) {
    return Math.max(0, Math.min(MAX_STARS, Math.round(state.stars)));
  }
  const reps = state.fsrsCard?.reps ?? 0;
  const lapses = state.fsrsCard?.lapses ?? 0;
  if (lapses > 0 && reps <= 1) return 0;
  if (reps >= 1) return Math.min(2, reps);
  return 0;
}

export function calculateStarChange(
  currentStars: number,
  outcome: {
    isCorrect: boolean;
    responseTimeMs?: number;
    rating?: 1 | 2 | 3 | 4;
  },
): StarChangeResult {
  const prev = Math.max(0, Math.min(MAX_STARS, Math.round(currentStars)));

  if (!outcome.isCorrect || outcome.rating === 1) {
    const nextStars = Math.max(0, prev - 1);
    return {
      previousStars: prev,
      nextStars,
      delta: -1,
      isQuick: false,
      justMastered: false,
      isMastered: nextStars >= MAX_STARS,
    };
  }

  const isQuick =
    (outcome.responseTimeMs !== undefined &&
      outcome.responseTimeMs <= QUICK_MASTERY_MS) ||
    outcome.rating === 4;
  const delta: 1 | 2 = isQuick ? 2 : 1;
  const nextStars = Math.min(MAX_STARS, prev + delta);

  return {
    previousStars: prev,
    nextStars,
    delta,
    isQuick,
    justMastered: prev < MAX_STARS && nextStars >= MAX_STARS,
    isMastered: nextStars >= MAX_STARS,
  };
}

function orderUnseenForLevel(
  unseenItems: readonly VocabItem[],
  targetLevel: JlptLevel,
  adaptive: AdaptiveProfile,
): VocabItem[] {
  if (!adaptive.enabled) {
    const ordered: VocabItem[] = [];
    for (const lvl of JLPT_LEVELS) {
      const bucket = unseenItems.filter((item) => item.jlpt === lvl);
      if (bucket.length > 0) {
        ordered.push(...orderLevelPoolWithCuratedBoost(bucket));
      }
    }
    return ordered;
  }

  const targetIdx = JLPT_LEVELS.indexOf(targetLevel);
  const explicitSkipped = new Set(adaptive.skippedItemIds);

  const primaryLevels: JlptLevel[] = [
    targetLevel,
    ...JLPT_LEVELS.filter((lvl) => JLPT_LEVELS.indexOf(lvl) > targetIdx),
  ];
  const fallbackLevels: JlptLevel[] = JLPT_LEVELS.filter(
    (lvl) => JLPT_LEVELS.indexOf(lvl) < targetIdx,
  ).reverse();

  const primaryPool: VocabItem[] = [];
  const skippedPool: VocabItem[] = [];

  for (const item of unseenItems) {
    const itemIdx = JLPT_LEVELS.indexOf(item.jlpt);
    if (explicitSkipped.has(item.id) || itemIdx < targetIdx) {
      skippedPool.push(item);
    } else {
      primaryPool.push(item);
    }
  }

  const ordered: VocabItem[] = [];
  for (const lvl of primaryLevels) {
    const bucket = primaryPool.filter((item) => item.jlpt === lvl);
    if (bucket.length > 0) {
      ordered.push(...orderLevelPoolWithCuratedBoost(bucket));
    }
  }
  for (const lvl of [...primaryLevels, ...fallbackLevels]) {
    const bucket = skippedPool.filter((item) => item.jlpt === lvl);
    if (bucket.length > 0) {
      ordered.push(...orderLevelPoolWithCuratedBoost(bucket));
    }
  }
  return ordered;
}

export function syncDailyCohort(
  existingCohort: DailyCohort | null,
  allItems: readonly VocabItem[],
  cardStateMap: ReadonlyMap<string, CardStateLikeWithStars>,
  dailyNewCards: number,
  adaptive: AdaptiveProfile,
  now: Date = new Date(),
): DailyCohort {
  const todayKey = getLocalDateKey(now);
  const targetSize = Math.max(0, Math.round(dailyNewCards));
  const validIds = new Set(allItems.map((item) => item.id));

  const existingIds =
    existingCohort && existingCohort.date === todayKey
      ? existingCohort.itemIds.filter((id) => validIds.has(id))
      : [];

  const existingOrder = new Map<string, number>();
  existingIds.forEach((id, idx) => existingOrder.set(id, idx));

  const todayCardStateIds: string[] = [];
  for (const [id, state] of cardStateMap.entries()) {
    if (!validIds.has(id)) continue;
    const isIntroducedToday =
      state.introducedDate === todayKey ||
      (!state.introducedDate &&
        state.lastReviewedAt !== undefined &&
        getLocalDateKey(new Date(state.lastReviewedAt)) === todayKey);
    if (isIntroducedToday) {
      todayCardStateIds.push(id);
    }
  }

  const allCandidateIds = Array.from(
    new Set([...existingIds, ...todayCardStateIds]),
  );

  const masteredToday: string[] = [];
  const inProgressToday: string[] = [];
  const unstartedExisting: string[] = [];

  for (const id of allCandidateIds) {
    const state = cardStateMap.get(id);
    if (!state) {
      unstartedExisting.push(id);
    } else if (getCardStars(state) >= MAX_STARS) {
      masteredToday.push(id);
    } else {
      inProgressToday.push(id);
    }
  }

  masteredToday.sort((a, b) => {
    const orderA = existingOrder.get(a) ?? Number.MAX_SAFE_INTEGER;
    const orderB = existingOrder.get(b) ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    const tsA = cardStateMap.get(a)?.lastReviewedAt
      ? new Date(cardStateMap.get(a)!.lastReviewedAt!).getTime()
      : 0;
    const tsB = cardStateMap.get(b)?.lastReviewedAt
      ? new Date(cardStateMap.get(b)!.lastReviewedAt!).getTime()
      : 0;
    return tsA - tsB;
  });

  inProgressToday.sort((a, b) => {
    const starsDiff =
      getCardStars(cardStateMap.get(b)) - getCardStars(cardStateMap.get(a));
    if (starsDiff !== 0) return starsDiff;
    const orderA = existingOrder.get(a) ?? Number.MAX_SAFE_INTEGER;
    const orderB = existingOrder.get(b) ?? Number.MAX_SAFE_INTEGER;
    return orderA - orderB;
  });

  const prioritized = [
    ...masteredToday,
    ...inProgressToday,
    ...unstartedExisting,
  ];
  let keptIds = prioritized.slice(0, targetSize);

  if (keptIds.length < targetSize) {
    const keptSet = new Set(keptIds);
    const unseenCandidates = allItems.filter(
      (item) => !cardStateMap.has(item.id) && !keptSet.has(item.id),
    );
    const ordered = orderUnseenForLevel(
      unseenCandidates,
      adaptive.currentLevel,
      adaptive,
    );
    const needed = targetSize - keptIds.length;
    keptIds = [...keptIds, ...ordered.slice(0, needed).map((item) => item.id)];
  }

  return { date: todayKey, itemIds: keptIds };
}

export function swapCohortUnstartedToLevel(
  cohort: DailyCohort,
  targetLevel: JlptLevel,
  allItems: readonly VocabItem[],
  cardStateMap: ReadonlyMap<string, CardStateLikeWithStars>,
  adaptive: AdaptiveProfile,
): DailyCohort {
  const startedIds: string[] = [];
  let unstartedCount = 0;

  for (const id of cohort.itemIds) {
    if (cardStateMap.has(id)) {
      startedIds.push(id);
    } else {
      unstartedCount += 1;
    }
  }

  if (unstartedCount === 0) {
    return cohort;
  }

  const startedSet = new Set(startedIds);
  const candidates = allItems.filter(
    (item) => !cardStateMap.has(item.id) && !startedSet.has(item.id),
  );
  const ordered = orderUnseenForLevel(candidates, targetLevel, {
    ...adaptive,
    currentLevel: targetLevel,
  });

  return {
    date: cohort.date,
    itemIds: [
      ...startedIds,
      ...ordered.slice(0, unstartedCount).map((item) => item.id),
    ],
  };
}

export interface MasteryLevelStat {
  total: number;
  mastered: number;
  inProgress: number;
  skipped: number;
}

export interface MasteryDashboardSummary {
  cohort: DailyCohort;
  dailyTotal: number;
  dailyMasteredCount: number;
  dailyUnmasteredCount: number;
  dailyStarsEarned: number;
  dailyStarsTotal: number;
  allDailyMastered: boolean;
  pastUnmasteredCount: number;
  masteredTotal: number;
  totalCount: number;
  unseenRemainingCount: number;
  skippedCount: number;
  levelStats: Record<JlptLevel, MasteryLevelStat>;
}

export function getMasteryDashboardSummary(
  allItems: readonly VocabItem[],
  cardStates: readonly CardStateLikeWithStars[],
  existingCohort: DailyCohort | null,
  dailyNewCards: number,
  adaptive: AdaptiveProfile,
  now: Date = new Date(),
): MasteryDashboardSummary {
  const stateMap = new Map<string, CardStateLikeWithStars>();
  for (const state of cardStates) {
    stateMap.set(state.itemId, state);
  }

  const cohort = syncDailyCohort(
    existingCohort,
    allItems,
    stateMap,
    dailyNewCards,
    adaptive,
    now,
  );
  const cohortSet = new Set(cohort.itemIds);

  let dailyMasteredCount = 0;
  let dailyStarsEarned = 0;
  for (const id of cohort.itemIds) {
    const stars = getCardStars(stateMap.get(id));
    dailyStarsEarned += stars;
    if (stars >= MAX_STARS) {
      dailyMasteredCount += 1;
    }
  }

  const targetIdx = JLPT_LEVELS.indexOf(adaptive.currentLevel);
  const explicitSkipped = new Set(adaptive.skippedItemIds);

  let pastUnmasteredCount = 0;
  let masteredTotal = 0;
  let unseenRemainingCount = 0;
  let skippedCount = 0;

  const levelStats: Record<JlptLevel, MasteryLevelStat> = {
    N5: { total: 0, mastered: 0, inProgress: 0, skipped: 0 },
    N4: { total: 0, mastered: 0, inProgress: 0, skipped: 0 },
    N3: { total: 0, mastered: 0, inProgress: 0, skipped: 0 },
  };

  for (const item of allItems) {
    const stat = levelStats[item.jlpt];
    stat.total += 1;

    const state = stateMap.get(item.id);
    if (state) {
      const stars = getCardStars(state);
      if (stars >= MAX_STARS) {
        masteredTotal += 1;
        stat.mastered += 1;
      } else {
        stat.inProgress += 1;
        if (!cohortSet.has(item.id)) {
          pastUnmasteredCount += 1;
        }
      }
    } else {
      if (!cohortSet.has(item.id)) {
        unseenRemainingCount += 1;
      }
      if (
        adaptive.enabled &&
        (explicitSkipped.has(item.id) ||
          JLPT_LEVELS.indexOf(item.jlpt) < targetIdx)
      ) {
        skippedCount += 1;
        stat.skipped += 1;
      }
    }
  }

  return {
    cohort,
    dailyTotal: cohort.itemIds.length,
    dailyMasteredCount,
    dailyUnmasteredCount: cohort.itemIds.length - dailyMasteredCount,
    dailyStarsEarned,
    dailyStarsTotal: cohort.itemIds.length * MAX_STARS,
    allDailyMastered: cohort.itemIds.length - dailyMasteredCount === 0,
    pastUnmasteredCount,
    masteredTotal,
    totalCount: allItems.length,
    unseenRemainingCount,
    skippedCount,
    levelStats,
  };
}

export interface MasteryCardPick {
  item: VocabItem;
  source: CardSource;
  currentStars: number;
}

function applyCooldown<T extends { id: string }>(
  pool: readonly T[],
  recentItemIds: readonly string[],
  allowRelax: boolean,
): T[] {
  if (pool.length === 0) return [];
  if (recentItemIds.length === 0) return [...pool];

  const avoid3 = new Set(recentItemIds.slice(0, 3));
  const filtered3 = pool.filter((item) => !avoid3.has(item.id));
  if (filtered3.length > 0) return filtered3;

  const last1 = recentItemIds[0];
  const filtered1 = pool.filter((item) => item.id !== last1);
  if (filtered1.length > 0) return filtered1;

  return allowRelax ? [...pool] : [];
}

function weightedPick<T>(
  items: readonly T[],
  getWeight: (item: T) => number,
  rng: () => number,
): T | null {
  if (items.length === 0) return null;
  let total = 0;
  const weights = items.map((item) => {
    const w = Math.max(0, getWeight(item));
    total += w;
    return w;
  });

  if (total <= 0) {
    const idx = Math.min(items.length - 1, Math.floor(rng() * items.length));
    return items[idx];
  }

  let threshold = rng() * total;
  for (let i = 0; i < items.length; i += 1) {
    threshold -= weights[i];
    if (threshold <= 0) {
      return items[i];
    }
  }
  return items[items.length - 1];
}

function computeAgeBoost(
  state: CardStateLikeWithStars | undefined,
  now: Date,
): number {
  if (!state?.lastReviewedAt) return 1;
  const ts = new Date(state.lastReviewedAt).getTime();
  if (!Number.isFinite(ts)) return 1;
  const days = Math.max(0, (now.getTime() - ts) / 86_400_000);
  return 1 + Math.min(3, days * 0.4);
}

export function pickNextMasteryCard(params: {
  allItems: readonly VocabItem[];
  cardStateMap: ReadonlyMap<string, CardStateLikeWithStars>;
  dailyCohort: DailyCohort;
  adaptive: AdaptiveProfile;
  recentItemIds: readonly string[];
  bonusActiveIds: readonly string[];
  now?: Date;
  rng?: () => number;
}): MasteryCardPick | null {
  const {
    allItems,
    cardStateMap,
    dailyCohort,
    adaptive,
    recentItemIds,
    bonusActiveIds,
    now = new Date(),
    rng = Math.random,
  } = params;

  if (allItems.length === 0) return null;

  const todayKey = getLocalDateKey(now);
  const itemById = new Map<string, VocabItem>();
  for (const item of allItems) {
    itemById.set(item.id, item);
  }

  const cohortSet = new Set(dailyCohort.itemIds);
  const bonusSet = new Set(bonusActiveIds);
  const targetIdx = JLPT_LEVELS.indexOf(adaptive.currentLevel);
  const explicitSkipped = new Set(adaptive.skippedItemIds);

  const dailyUnmastered: VocabItem[] = [];
  for (const id of dailyCohort.itemIds) {
    const item = itemById.get(id);
    if (!item) continue;
    if (getCardStars(cardStateMap.get(id)) < MAX_STARS) {
      dailyUnmastered.push(item);
    }
  }

  const pastUnmastered: VocabItem[] = [];
  const masteredPool: VocabItem[] = [];
  const skippedEasyPool: VocabItem[] = [];
  const futureUnseenCurrentAndAbove: VocabItem[] = [];
  const bonusInProgress: VocabItem[] = [];

  for (const item of allItems) {
    const state = cardStateMap.get(item.id);
    if (state) {
      const stars = getCardStars(state);
      if (stars >= MAX_STARS) {
        masteredPool.push(item);
      } else if (bonusSet.has(item.id) && !cohortSet.has(item.id)) {
        bonusInProgress.push(item);
      } else if (!cohortSet.has(item.id)) {
        pastUnmastered.push(item);
      }
      continue;
    }

    if (cohortSet.has(item.id)) {
      continue;
    }

    const itemIdx = JLPT_LEVELS.indexOf(item.jlpt);
    if (
      adaptive.enabled &&
      (explicitSkipped.has(item.id) || itemIdx < targetIdx)
    ) {
      skippedEasyPool.push(item);
    } else {
      futureUnseenCurrentAndAbove.push(item);
    }
  }

  // Prioritize currentLevel unseen items for future pool, falling back to higher levels then skipped
  const futureCurrentLevel = adaptive.enabled
    ? futureUnseenCurrentAndAbove.filter(
        (item) => item.jlpt === adaptive.currentLevel,
      )
    : futureUnseenCurrentAndAbove;
  const futureUnseenPool =
    futureCurrentLevel.length > 0
      ? futureCurrentLevel
      : futureUnseenCurrentAndAbove.length > 0
        ? futureUnseenCurrentAndAbove
        : skippedEasyPool;

  const lastItem = recentItemIds[0] ? itemById.get(recentItemIds[0]) : undefined;
  const lastWasCurated = lastItem ? isCuratedItem(lastItem) : false;

  const pickFromDaily = (allowRelax: boolean): MasteryCardPick | null => {
    const candidates = applyCooldown(dailyUnmastered, recentItemIds, allowRelax);
    const chosen = weightedPick(
      candidates,
      (item) => {
        const stars = getCardStars(cardStateMap.get(item.id));
        const rel = getTravelRelevance(item);
        return (MAX_STARS + 1 - stars) * (1 + rel.weight * 0.2);
      },
      rng,
    );
    if (!chosen) return null;
    return {
      item: chosen,
      source: 'daily',
      currentStars: getCardStars(cardStateMap.get(chosen.id)),
    };
  };

  const pickFromPastUnmastered = (
    allowRelax: boolean,
  ): MasteryCardPick | null => {
    const candidates = applyCooldown(pastUnmastered, recentItemIds, allowRelax);
    const chosen = weightedPick(
      candidates,
      (item) => {
        const state = cardStateMap.get(item.id);
        const stars = getCardStars(state);
        const rel = getTravelRelevance(item);
        return (
          (MAX_STARS + 1 - stars) *
          computeAgeBoost(state, now) *
          (0.8 + rel.weight * 0.2)
        );
      },
      rng,
    );
    if (!chosen) return null;
    return {
      item: chosen,
      source: 'past-unmastered',
      currentStars: getCardStars(cardStateMap.get(chosen.id)),
    };
  };

  const pickFromMastered = (allowRelax: boolean): MasteryCardPick | null => {
    const candidates = applyCooldown(masteredPool, recentItemIds, allowRelax);
    const chosen = weightedPick(
      candidates,
      (item) => {
        const state = cardStateMap.get(item.id);
        const isDue = state ? new Date(state.due).getTime() <= now.getTime() : false;
        const isPastDay = state?.introducedDate !== todayKey;
        const rel = getTravelRelevance(item);
        return (
          (isDue ? 3 : 1) *
          (isPastDay ? 2 : 0.6) *
          computeAgeBoost(state, now) *
          (0.8 + rel.weight * 0.15)
        );
      },
      rng,
    );
    if (!chosen) return null;
    return {
      item: chosen,
      source: 'mastered',
      currentStars: getCardStars(cardStateMap.get(chosen.id)),
    };
  };

  const pickFromSpotCheck = (): MasteryCardPick | null => {
    const candidates = applyCooldown(skippedEasyPool, recentItemIds, false);
    const chosen = weightedPick(
      candidates,
      (item) => getTravelRelevance(item).weight,
      rng,
    );
    if (!chosen) return null;
    return {
      item: chosen,
      source: 'spot-check',
      currentStars: 0,
    };
  };

  const pickFromFuture = (allowRelax: boolean): MasteryCardPick | null => {
    const activeCandidates = applyCooldown(
      bonusInProgress,
      recentItemIds,
      allowRelax,
    );
    const freshCandidates = applyCooldown(
      futureUnseenPool,
      recentItemIds,
      allowRelax,
    );

    const mustFinishBonus = bonusInProgress.length >= BONUS_ACTIVE_CAP;
    const useActive =
      activeCandidates.length > 0 &&
      (mustFinishBonus || freshCandidates.length === 0 || rng() < 0.45);

    if (useActive) {
      const chosen = weightedPick(
        activeCandidates,
        (item) => {
          const stars = getCardStars(cardStateMap.get(item.id));
          const rel = getTravelRelevance(item);
          return (MAX_STARS + 1 - stars) * (1 + rel.weight * 0.2);
        },
        rng,
      );
      if (chosen) {
        return {
          item: chosen,
          source: 'future',
          currentStars: getCardStars(cardStateMap.get(chosen.id)),
        };
      }
    }

    if (freshCandidates.length > 0) {
      const hasNonCurated = freshCandidates.some((i) => !isCuratedItem(i));
      const chosen = weightedPick(
        freshCandidates,
        (item) => {
          const rel = getTravelRelevance(item);
          if (lastWasCurated && hasNonCurated && isCuratedItem(item)) {
            return rel.weight * 0.35;
          }
          return rel.weight;
        },
        rng,
      );
      if (chosen) {
        return {
          item: chosen,
          source: 'future',
          currentStars: 0,
        };
      }
    }

    return null;
  };

  const shouldOfferSpotCheck =
    adaptive.enabled &&
    adaptive.reviewsSinceSneakIn >= SNEAK_IN_INTERVAL &&
    skippedEasyPool.length > 0;

  interface BucketOption {
    weight: number;
    pick: () => MasteryCardPick | null;
  }

  const buckets: BucketOption[] = [];

  if (dailyUnmastered.length > 0) {
    // Daily Mastery Phase: focus on today's cohort, sprinkle past-unmastered > mastered + spot-check
    const dPick = pickFromDaily(false);
    if (dPick) buckets.push({ weight: 65, pick: () => dPick });

    const pPick = pickFromPastUnmastered(false);
    if (pPick) buckets.push({ weight: 18, pick: () => pPick });

    const mPick = pickFromMastered(false);
    if (mPick) buckets.push({ weight: 10, pick: () => mPick });

    if (shouldOfferSpotCheck) {
      const sPick = pickFromSpotCheck();
      if (sPick) buckets.push({ weight: 12, pick: () => sPick });
    }

    if (buckets.length > 0) {
      const chosenBucket = weightedPick(buckets, (b) => b.weight, rng);
      if (chosenBucket) return chosenBucket.pick();
    }

    // Fallback with relaxed cooldown (e.g. only 1 daily card left and no other pools)
    return (
      pickFromDaily(true) ??
      pickFromPastUnmastered(true) ??
      pickFromMastered(true)
    );
  }

  // Bonus Future-Words Phase: all daily words mastered -> move to random future travel/conversation words!
  const fPick = pickFromFuture(false);
  if (fPick) buckets.push({ weight: 68, pick: () => fPick });

  const pPick = pickFromPastUnmastered(false);
  if (pPick) buckets.push({ weight: 18, pick: () => pPick });

  const mPick = pickFromMastered(false);
  if (mPick) buckets.push({ weight: 10, pick: () => mPick });

  if (shouldOfferSpotCheck) {
    const sPick = pickFromSpotCheck();
    if (sPick) buckets.push({ weight: 10, pick: () => sPick });
  }

  if (buckets.length > 0) {
    const chosenBucket = weightedPick(buckets, (b) => b.weight, rng);
    if (chosenBucket) return chosenBucket.pick();
  }

  return (
    pickFromFuture(true) ??
    pickFromPastUnmastered(true) ??
    pickFromMastered(true)
  );
}
