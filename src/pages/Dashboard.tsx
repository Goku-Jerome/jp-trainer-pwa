import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Download, Play, Sparkles, Trophy, X, Zap } from 'lucide-react';
import {
  db,
  DEFAULT_SETTINGS,
  ensureUserSettings,
  updateUserSettings,
  useDexieLiveQueryState,
  type CardStateRecord,
  type UserSettings,
} from '../db/database';
import {
  DEFAULT_ADAPTIVE_PROFILE,
  JLPT_LEVELS,
} from '../engine/adaptiveEngine';
import { getMasteryDashboardSummary } from '../engine/masteryEngine';
import { loadAllDecks, subscribeDeckChanges } from '../engine/sessionManager';
import type { UpdateBannerInfo } from '../hooks/useAutoUpdate';
import type { VocabItem } from '../types/curriculum';

export interface DashboardProps {
  hasLocalAI: boolean;
  updateBanner?: UpdateBannerInfo | null;
  isInstallingApp?: boolean;
  installProgress?: number | null;
  installMessage?: string | null;
  onDismissUpdateBanner?: () => void;
  onApplyAppUpdate?: () => Promise<void> | void;
  onStartReview: (
    pool: VocabItem[],
    initialCardStates: CardStateRecord[],
    initialSettings: UserSettings,
  ) => void;
}

export function Dashboard({
  hasLocalAI,
  updateBanner = null,
  isInstallingApp = false,
  installProgress = null,
  installMessage = null,
  onDismissUpdateBanner,
  onApplyAppUpdate,
  onStartReview,
}: DashboardProps) {
  const [items, setItems] = useState<VocabItem[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const fetchDecks = () => {
      loadAllDecks()
        .then((loaded) => {
          if (mounted) {
            setItems(loaded);
            setLoadError(null);
          }
        })
        .catch((err: unknown) => {
          if (mounted) {
            setLoadError(
              err instanceof Error ? err.message : 'Unable to load decks.',
            );
          }
        });
    };

    fetchDecks();
    const unsubscribe = subscribeDeckChanges(fetchDecks);
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const { data: cardStates, isLoaded: isCardStatesLoaded } =
    useDexieLiveQueryState(() => db.cardStates.toArray(), [], []);
  const { data: settings, isLoaded: isSettingsLoaded } =
    useDexieLiveQueryState(
      () => db.settings.get('user'),
      [],
      DEFAULT_SETTINGS,
    );

  const isHydrated =
    isCardStatesLoaded &&
    isSettingsLoaded &&
    settings !== undefined &&
    items.length > 0;

  useEffect(() => {
    if (isSettingsLoaded && settings === undefined) {
      void ensureUserSettings();
    }
  }, [isSettingsLoaded, settings]);

  const effectiveSettings = settings ?? DEFAULT_SETTINGS;
  const adaptive = effectiveSettings.adaptive ?? DEFAULT_ADAPTIVE_PROFILE;

  const summary = useMemo(
    () =>
      getMasteryDashboardSummary(
        items,
        cardStates,
        effectiveSettings.dailyCohort,
        effectiveSettings.dailyNewCards,
        adaptive,
      ),
    [
      items,
      cardStates,
      effectiveSettings.dailyCohort,
      effectiveSettings.dailyNewCards,
      adaptive,
    ],
  );

  // Persist synced today cohort only after IndexedDB hydration completes
  useEffect(() => {
    if (!isHydrated) return;
    if (
      JSON.stringify(effectiveSettings.dailyCohort) !==
      JSON.stringify(summary.cohort)
    ) {
      void updateUserSettings({ dailyCohort: summary.cohort });
    }
  }, [isHydrated, effectiveSettings.dailyCohort, summary.cohort]);

  const dailyStarPct =
    summary.dailyStarsTotal > 0
      ? Math.round((summary.dailyStarsEarned / summary.dailyStarsTotal) * 100)
      : 100;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
            Offline JLPT Trainer
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">
            Today&apos;s Study
          </h1>
        </div>
        {hasLocalAI && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
            <Sparkles className="h-3.5 w-3.5" />
            PC AI Ready
          </span>
        )}
      </header>

      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {loadError}
        </div>
      )}

      {updateBanner && (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900">
          <div className="flex-1 space-y-2">
            <p>{updateBanner.text}</p>
            {isInstallingApp && installProgress !== null && (
              <div className="space-y-1">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-emerald-200">
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all duration-200"
                    style={{ width: `${installProgress}%` }}
                  />
                </div>
                {installMessage && (
                  <p className="text-[11px] text-emerald-800">
                    {installMessage}
                  </p>
                )}
              </div>
            )}
            {!isInstallingApp && installMessage && (
              <p className="text-[11px] text-emerald-800">{installMessage}</p>
            )}
            {updateBanner.hasAppUpdate && onApplyAppUpdate && (
              <button
                type="button"
                disabled={isInstallingApp}
                onClick={() => void onApplyAppUpdate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                {isInstallingApp ? 'Installing…' : 'Update'}
              </button>
            )}
          </div>
          {onDismissUpdateBanner && (
            <button
              type="button"
              onClick={onDismissUpdateBanner}
              aria-label="Dismiss update notice"
              className="rounded p-0.5 text-emerald-600 hover:bg-emerald-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Unified N5-N3 Course Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700">
                  {adaptive.enabled ? (
                    <>
                      <Zap className="h-3 w-3" />
                      Adaptive · {adaptive.currentLevel}
                    </>
                  ) : (
                    'Sequential · N5–N3'
                  )}
                </span>
              </div>
              <h2 className="mt-1 text-lg font-bold text-slate-900">
                JLPT N5–N3 Travel Course
              </h2>
              <p className="text-sm text-slate-500">
                3-star mastery prioritizing travel &amp; everyday conversation
              </p>
            </div>
          </div>
        </div>

        {/* Counts */}
        <div className="mt-5 grid grid-cols-3 gap-2.5">
          <div className="rounded-xl bg-indigo-50 p-3 text-center">
            <p className="text-2xl font-bold text-indigo-700">
              {summary.dailyMasteredCount}/{summary.dailyTotal}
            </p>
            <p className="text-xs font-medium text-indigo-800">
              Daily ★★★
            </p>
          </div>
          <div className="rounded-xl bg-amber-50 p-3 text-center">
            <p className="text-2xl font-bold text-amber-700">
              {summary.pastUnmasteredCount}
            </p>
            <p className="text-xs font-medium text-amber-800">Past Review</p>
          </div>
          <div className="rounded-xl bg-emerald-50 p-3 text-center">
            <p className="text-2xl font-bold text-emerald-700">
              {summary.masteredTotal}/{summary.totalCount}
            </p>
            <p className="text-xs font-medium text-emerald-800">Mastered</p>
          </div>
        </div>

        {/* Daily Star Progress Bar */}
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-xs text-slate-500">
            <span>Today&apos;s star mastery</span>
            <span className="font-medium text-slate-700">
              {summary.dailyStarsEarned}/{summary.dailyStarsTotal} ★ (
              {dailyStarPct}%)
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                summary.allDailyMastered ? 'bg-emerald-500' : 'bg-indigo-600'
              }`}
              style={{ width: `${dailyStarPct}%` }}
            />
          </div>
        </div>

        {/* 3-Tier JLPT Progress Strip */}
        <div className="mt-4 grid grid-cols-3 gap-2">
          {JLPT_LEVELS.map((lvl) => {
            const stat = summary.levelStats[lvl];
            const isCurrent = adaptive.enabled && adaptive.currentLevel === lvl;
            return (
              <div
                key={lvl}
                className={`rounded-xl border px-3 py-2 ${
                  isCurrent
                    ? 'border-indigo-200 bg-indigo-50/50'
                    : 'border-slate-100 bg-slate-50/70'
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span
                    className={`font-bold ${
                      isCurrent ? 'text-indigo-700' : 'text-slate-700'
                    }`}
                  >
                    {lvl}
                  </span>
                  <span className="font-medium text-slate-500">
                    {stat.mastered}/{stat.total}
                  </span>
                </div>
                {stat.skipped > 0 && (
                  <p className="mt-0.5 text-[10px] font-medium text-amber-700">
                    {stat.skipped} skipped
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {adaptive.enabled && summary.skippedCount > 0 && (
          <p className="mt-2.5 text-xs text-slate-500">
            {summary.skippedCount} skipped easier words will sneak in
            periodically as spot-checks.
          </p>
        )}

        {/* CTA */}
        <div className="mt-5 flex flex-col gap-2.5">
          {summary.allDailyMastered && summary.dailyTotal > 0 && (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
              <Trophy className="h-4 w-4 text-emerald-600" />
              Daily Goal Mastered! ★★★ Ready for future travel words.
            </div>
          )}

          <button
            type="button"
            disabled={!isHydrated}
            onClick={() =>
              onStartReview(items, cardStates, {
                ...effectiveSettings,
                dailyCohort: summary.cohort,
              })
            }
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-50"
          >
            <Play className="h-4 w-4 fill-current" />
            {summary.allDailyMastered
              ? 'Practice Future Travel Words'
              : `Start Daily Study (${summary.dailyUnmasteredCount} to master)`}
          </button>
        </div>
      </section>
    </div>
  );
}
