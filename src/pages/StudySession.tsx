import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Award, Trophy, X, Zap } from 'lucide-react';
import { GrammarExplainDrawer } from '../components/ai/GrammarExplainDrawer';
import {
  MultipleChoice,
  type MultipleChoiceRateMeta,
} from '../components/drills/MultipleChoice';
import {
  db,
  DEFAULT_SETTINGS,
  useDexieLiveQuery,
  type CardStateRecord,
  type UserSettings,
} from '../db/database';
import { previewIntervals, Rating, scheduleCard, type Grade } from '../db/fsrs';
import {
  DEFAULT_ADAPTIVE_PROFILE,
  evaluateReviewForAdaptive,
} from '../engine/adaptiveEngine';
import {
  calculateStarChange,
  getCardStars,
  getLocalDateKey,
  MAX_STARS,
  pickNextMasteryCard,
  swapCohortUnstartedToLevel,
  syncDailyCohort,
  type MasteryCardPick,
} from '../engine/masteryEngine';
import { loadGrammarDeck } from '../services/precomputedData';
import type {
  AdaptiveEvent,
  AdaptiveProfile,
  CardSource,
  DailyCohort,
  VocabItem,
} from '../types/curriculum';
import type { PrecomputedGrammarEntry } from '../types/precomputed';

export interface StudySessionProps {
  pool: VocabItem[];
  initialCardStates: CardStateRecord[];
  initialSettings: UserSettings;
  hasLocalAI: boolean;
  activeModel: string;
  onExit: () => void;
}

interface CommittedCardSnapshot {
  seq: number;
  item: VocabItem;
  source: CardSource;
  existing: CardStateRecord | undefined;
  previousStars: number;
  wasAllMastered: boolean;
  preAdaptive: AdaptiveProfile;
  preCohort: DailyCohort;
  responseTimeMs?: number;
  rating: Grade;
  now: Date;
  logId?: number;
}

function describeAdaptiveEvent(event: AdaptiveEvent): string {
  switch (event.type) {
    case 'fast-track':
      return `${event.fromLevel} felt easy — fast-tracked to ${event.toLevel}! (${event.skippedCount} remaining ${event.fromLevel} words will sneak in occasionally as spot-checks.)`;
    case 'level-up':
      return `Completed ${event.fromLevel} — advancing to ${event.toLevel}!`;
    case 'step-down':
      return `Adjusting pace from ${event.fromLevel} back to ${event.toLevel} to reinforce earlier words.`;
    case 'sneak-in-missed':
      return `Missed a ${event.fromLevel} spot-check — bringing it back soon.`;
  }
}

function computeCohortProgress(
  cohort: DailyCohort,
  cardStateMap: ReadonlyMap<string, CardStateRecord>,
) {
  let mastered = 0;
  let starsEarned = 0;
  for (const id of cohort.itemIds) {
    const stars = getCardStars(cardStateMap.get(id));
    starsEarned += stars;
    if (stars >= MAX_STARS) {
      mastered += 1;
    }
  }
  const total = cohort.itemIds.length;
  const starsTotal = total * MAX_STARS;
  return {
    mastered,
    total,
    starsEarned,
    starsTotal,
    allMastered: mastered >= total,
  };
}

export function StudySession({
  pool,
  initialCardStates,
  initialSettings,
  hasLocalAI,
  activeModel,
  onExit,
}: StudySessionProps) {
  const settings = useDexieLiveQuery(
    () => db.settings.get('user'),
    [],
    initialSettings,
  );
  const ollamaUrl = settings?.ollamaUrl ?? DEFAULT_SETTINGS.ollamaUrl;
  const autoPlayAudio =
    settings?.autoPlayAudio ?? DEFAULT_SETTINGS.autoPlayAudio;
  const speechRate = settings?.speechRate ?? DEFAULT_SETTINGS.speechRate;

  const cardStateMapRef = useRef<Map<string, CardStateRecord> | null>(null);
  if (cardStateMapRef.current === null) {
    const map = new Map<string, CardStateRecord>();
    for (const cs of initialCardStates) {
      map.set(cs.itemId, cs);
    }
    cardStateMapRef.current = map;
  }

  const adaptiveRef = useRef(
    initialSettings.adaptive ?? DEFAULT_ADAPTIVE_PROFILE,
  );
  const cohortRef = useRef<DailyCohort>(
    syncDailyCohort(
      initialSettings.dailyCohort,
      pool,
      cardStateMapRef.current,
      initialSettings.dailyNewCards,
      adaptiveRef.current,
    ),
  );
  const recentIdsRef = useRef<string[]>([]);
  const bonusActiveIdsRef = useRef<Set<string>>(new Set());
  const committedCardRef = useRef<CommittedCardSnapshot | null>(null);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());

  const [currentPick, setCurrentPick] = useState<MasteryCardPick | null>(() =>
    pickNextMasteryCard({
      allItems: pool,
      cardStateMap: cardStateMapRef.current!,
      dailyCohort: cohortRef.current,
      adaptive: adaptiveRef.current,
      recentItemIds: [],
      bonusActiveIds: [],
    }),
  );
  const [pickSeq, setPickSeq] = useState(0);
  const [cardsAnswered, setCardsAnswered] = useState(0);
  const [grammarItem, setGrammarItem] = useState<VocabItem | null>(null);
  const [precomputedGrammarMap, setPrecomputedGrammarMap] = useState<
    Record<string, PrecomputedGrammarEntry>
  >({});
  const [adaptiveBanner, setAdaptiveBanner] = useState<AdaptiveEvent | null>(
    null,
  );
  const [justFinishedDailyBanner, setJustFinishedDailyBanner] = useState(false);

  const [cohortStats, setCohortStats] = useState(() =>
    computeCohortProgress(cohortRef.current, cardStateMapRef.current!),
  );

  useEffect(() => {
    let active = true;
    const deckIds = Array.from(new Set(pool.map((item) => item.deckId)));
    if (deckIds.length === 0) return;

    Promise.all(deckIds.map((deckId) => loadGrammarDeck(deckId)))
      .then((decks) => {
        if (!active) return;
        const merged: Record<string, PrecomputedGrammarEntry> = {};
        for (const entries of decks) {
          Object.assign(merged, entries);
        }
        setPrecomputedGrammarMap(merged);
      })
      .catch(() => {
        // Ignore missing precomputed grammar decks
      });

    return () => {
      active = false;
    };
  }, [pool]);

  const enqueuePersist = (work: () => Promise<void>): Promise<void> => {
    const next = persistQueueRef.current.then(work, work);
    persistQueueRef.current = next;
    return next;
  };

  // Persist initial synced cohort atomically if today's cohort was newly created or resized
  useEffect(() => {
    const prevJson = JSON.stringify(initialSettings.dailyCohort);
    const nextJson = JSON.stringify(cohortRef.current);
    if (prevJson !== nextJson) {
      void enqueuePersist(async () => {
        await db.transaction('rw', db.settings, async () => {
          const cur = (await db.settings.get('user')) ?? initialSettings;
          await db.settings.put({
            ...DEFAULT_SETTINGS,
            ...cur,
            dailyCohort: cohortRef.current,
            id: 'user',
          });
        });
      });
    }
  }, [initialSettings]);

  const currentRecord = currentPick
    ? cardStateMapRef.current.get(currentPick.item.id)
    : undefined;

  const intervals = useMemo(
    () => previewIntervals(currentRecord?.fsrsCard),
    [currentRecord?.fsrsCard],
  );

  const commitRating = (
    snapshot: CommittedCardSnapshot,
    finalRating: Grade,
    isUpgrade: boolean,
  ) => {
    const map = cardStateMapRef.current!;
    const todayKey = getLocalDateKey(snapshot.now);
    const starChange = calculateStarChange(snapshot.previousStars, {
      isCorrect: finalRating !== Rating.Again,
      responseTimeMs: snapshot.responseTimeMs,
      rating: finalRating,
    });

    const { card: nextFsrsCard, due } = scheduleCard(
      snapshot.existing?.fsrsCard,
      finalRating,
      snapshot.now,
    );

    const nextRecord: CardStateRecord = {
      itemId: snapshot.item.id,
      deckId: snapshot.item.deckId,
      due,
      fsrsCard: nextFsrsCard,
      stars: starChange.nextStars,
      introducedDate: snapshot.existing?.introducedDate ?? todayKey,
      lastReviewedAt: snapshot.now,
    };

    map.set(snapshot.item.id, nextRecord);

    if (snapshot.source === 'future') {
      if (starChange.nextStars < MAX_STARS) {
        bonusActiveIdsRef.current.add(snapshot.item.id);
      } else {
        bonusActiveIdsRef.current.delete(snapshot.item.id);
      }
    }

    const learnedIds = new Set(map.keys());
    const evaluation = evaluateReviewForAdaptive(
      snapshot.preAdaptive,
      {
        item: snapshot.item,
        rating: finalRating,
        firstTry: finalRating !== Rating.Again,
        isSneakIn: snapshot.source === 'spot-check',
        responseTimeMs: snapshot.responseTimeMs,
      },
      pool,
      learnedIds,
      snapshot.now,
    );
    adaptiveRef.current = evaluation.nextProfile;

    let nextCohort = snapshot.preCohort;
    if (evaluation.shouldSwapQueueToLevel) {
      nextCohort = swapCohortUnstartedToLevel(
        snapshot.preCohort,
        evaluation.shouldSwapQueueToLevel,
        pool,
        map,
        adaptiveRef.current,
      );
    }
    cohortRef.current = nextCohort;

    if (evaluation.event) {
      setAdaptiveBanner(evaluation.event);
    }

    const nextCohortStats = computeCohortProgress(nextCohort, map);
    setCohortStats(nextCohortStats);

    if (
      !snapshot.wasAllMastered &&
      nextCohortStats.allMastered &&
      nextCohortStats.total > 0
    ) {
      setJustFinishedDailyBanner(true);
    }

    const adaptiveToSave = adaptiveRef.current;
    const cohortToSave = nextCohort;

    void enqueuePersist(async () => {
      await db.transaction(
        'rw',
        db.cardStates,
        db.reviewLogs,
        db.settings,
        async () => {
          await db.cardStates.put(nextRecord);
          if (isUpgrade && snapshot.logId !== undefined) {
            await db.reviewLogs.update(snapshot.logId, {
              rating: finalRating,
            });
          } else {
            const logId = await db.reviewLogs.add({
              itemId: snapshot.item.id,
              rating: finalRating,
              reviewedAt: snapshot.now,
            });
            snapshot.logId = logId;
          }
          const curSettings =
            (await db.settings.get('user')) ?? initialSettings;
          await db.settings.put({
            ...DEFAULT_SETTINGS,
            ...curSettings,
            adaptive: adaptiveToSave,
            dailyCohort: cohortToSave,
            id: 'user',
          });
        },
      );
    });
  };

  const handleAnswer = (rating: Grade, meta: MultipleChoiceRateMeta) => {
    if (!currentPick || !cardStateMapRef.current) return;
    if (committedCardRef.current?.seq === pickSeq) return;

    const now = new Date();
    const existing = cardStateMapRef.current.get(currentPick.item.id);
    const wasAllMastered = computeCohortProgress(
      cohortRef.current,
      cardStateMapRef.current,
    ).allMastered;

    const snapshot: CommittedCardSnapshot = {
      seq: pickSeq,
      item: currentPick.item,
      source: currentPick.source,
      existing,
      previousStars: currentPick.currentStars,
      wasAllMastered,
      preAdaptive: adaptiveRef.current,
      preCohort: cohortRef.current,
      responseTimeMs: meta.responseTimeMs,
      rating,
      now,
    };
    committedCardRef.current = snapshot;
    commitRating(snapshot, rating, false);
  };

  const handleAdvance = (overrideRating?: Grade) => {
    if (!currentPick || !cardStateMapRef.current) return;

    const snapshot = committedCardRef.current;
    if (
      overrideRating !== undefined &&
      snapshot &&
      snapshot.seq === pickSeq &&
      overrideRating !== snapshot.rating
    ) {
      snapshot.rating = overrideRating;
      commitRating(snapshot, overrideRating, true);
    }

    const now = new Date();
    recentIdsRef.current = [
      currentPick.item.id,
      ...recentIdsRef.current.filter((id) => id !== currentPick.item.id),
    ].slice(0, 4);

    const nextPick = pickNextMasteryCard({
      allItems: pool,
      cardStateMap: cardStateMapRef.current,
      dailyCohort: cohortRef.current,
      adaptive: adaptiveRef.current,
      recentItemIds: recentIdsRef.current,
      bonusActiveIds: Array.from(bonusActiveIdsRef.current),
      now,
    });

    setCardsAnswered((prev) => prev + 1);
    setPickSeq((prev) => prev + 1);
    setCurrentPick(nextPick);
  };

  if (!currentPick) {
    return (
      <div className="flex flex-col items-center gap-5 rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
          <Award className="h-8 w-8" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-slate-900">Session Complete!</h2>
          <p className="mt-1 text-sm text-slate-500">
            You answered {cardsAnswered} cards in this session.
          </p>
        </div>
        <button
          type="button"
          onClick={onExit}
          className="min-h-[48px] w-full max-w-xs rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800"
        >
          Back to Dashboard
        </button>
      </div>
    );
  }

  const starProgressPct = cohortStats.allMastered
    ? 100
    : cohortStats.starsTotal > 0
      ? Math.round((cohortStats.starsEarned / cohortStats.starsTotal) * 100)
      : 100;

  return (
    <div className="flex flex-col gap-4">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Finish
        </button>
        <div className="text-xs font-semibold text-slate-500">
          {cohortStats.allMastered ? (
            <span className="text-emerald-700">
              Daily ★★★ Complete · Bonus Future ({cardsAnswered} reviewed)
            </span>
          ) : (
            <span>
              Daily Mastery: {cohortStats.mastered}/{cohortStats.total} ★★★
            </span>
          )}
        </div>
      </div>

      {/* Star Mastery Progress Bar */}
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            cohortStats.allMastered ? 'bg-emerald-500' : 'bg-indigo-600'
          }`}
          style={{ width: `${starProgressPct}%` }}
        />
      </div>

      {/* Daily Mastery Completed Banner */}
      {justFinishedDailyBanner && (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900">
          <div className="flex items-start gap-2">
            <Trophy className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              All daily words mastered (★★★)! Continuing with random travel
              &amp; conversation words from future days.
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onExit}
              className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
            >
              Done
            </button>
            <button
              type="button"
              onClick={() => setJustFinishedDailyBanner(false)}
              aria-label="Dismiss daily completion notice"
              className="rounded p-0.5 text-emerald-600 hover:bg-emerald-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Adaptive Feedback Banner */}
      {adaptiveBanner && (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs font-medium text-indigo-900">
          <div className="flex items-start gap-2">
            <Zap className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
            <span>{describeAdaptiveEvent(adaptiveBanner)}</span>
          </div>
          <button
            type="button"
            onClick={() => setAdaptiveBanner(null)}
            aria-label="Dismiss adaptive notice"
            className="rounded p-0.5 text-indigo-500 hover:bg-indigo-100 hover:text-indigo-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Active Drill */}
      <MultipleChoice
        key={`${currentPick.item.id}-${pickSeq}`}
        item={currentPick.item}
        pool={pool}
        showFurigana={settings?.showFurigana ?? DEFAULT_SETTINGS.showFurigana}
        autoPlayAudio={autoPlayAudio}
        speechRate={speechRate}
        currentStars={currentPick.currentStars}
        source={currentPick.source}
        disableEnterAdvance={grammarItem !== null}
        intervals={intervals}
        hasLocalAI={hasLocalAI}
        canExplainGrammar={
          hasLocalAI || Boolean(precomputedGrammarMap[currentPick.item.id])
        }
        onExplainGrammar={(item) => setGrammarItem(item)}
        onAnswer={handleAnswer}
        onAdvance={handleAdvance}
      />

      {grammarItem &&
        (hasLocalAI || Boolean(precomputedGrammarMap[grammarItem.id])) && (
          <GrammarExplainDrawer
            key={grammarItem.id}
            item={grammarItem}
            hasLocalAI={hasLocalAI}
            ollamaUrl={ollamaUrl}
            activeModel={activeModel}
            precomputed={precomputedGrammarMap[grammarItem.id] ?? null}
            speechRate={speechRate}
            onClose={() => setGrammarItem(null)}
          />
        )}
    </div>
  );
}
