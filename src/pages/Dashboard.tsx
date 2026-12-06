import { useEffect, useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, Play, Sparkles } from 'lucide-react';
import { db, DEFAULT_SETTINGS, useDexieLiveQuery } from '../db/database';
import {
  AVAILABLE_DECKS,
  getDeckSummary,
  loadDeck,
} from '../engine/sessionManager';
import type { VocabItem } from '../types/curriculum';

export interface DashboardProps {
  hasLocalAI: boolean;
  onStartReview: (deckId: string, queue: VocabItem[], pool: VocabItem[]) => void;
}

export function Dashboard({ hasLocalAI, onStartReview }: DashboardProps) {
  const deck = AVAILABLE_DECKS[0];
  const [items, setItems] = useState<VocabItem[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    loadDeck(deck.id)
      .then((loaded) => {
        if (mounted) {
          setItems(loaded);
          setLoadError(null);
        }
      })
      .catch((err: unknown) => {
        if (mounted) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to load deck.',
          );
        }
      });
    return () => {
      mounted = false;
    };
  }, [deck.id]);

  const cardStates = useDexieLiveQuery(() => db.cardStates.toArray(), [], []);
  const reviewLogs = useDexieLiveQuery(() => db.reviewLogs.toArray(), [], []);
  const settings = useDexieLiveQuery(
    () => db.settings.get('user'),
    [],
    DEFAULT_SETTINGS,
  );

  const summary = useMemo(() => {
    const dailyLimit = settings?.dailyNewCards ?? DEFAULT_SETTINGS.dailyNewCards;
    return getDeckSummary(deck.id, items, cardStates, reviewLogs, dailyLimit);
  }, [deck.id, items, cardStates, reviewLogs, settings?.dailyNewCards]);

  const progressPct =
    summary.totalCount > 0
      ? Math.round((summary.learnedCount / summary.totalCount) * 100)
      : 0;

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

      {/* Deck Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <span className="inline-flex rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700">
                {deck.jlpt}
              </span>
              <h2 className="mt-1 text-lg font-bold text-slate-900">
                {deck.title}
              </h2>
              <p className="text-sm text-slate-500">{deck.subtitle}</p>
            </div>
          </div>
        </div>

        {/* Counts */}
        <div className="mt-5 grid grid-cols-3 gap-2.5">
          <div className="rounded-xl bg-amber-50 p-3 text-center">
            <p className="text-2xl font-bold text-amber-700">
              {summary.dueCount}
            </p>
            <p className="text-xs font-medium text-amber-800">Due</p>
          </div>
          <div className="rounded-xl bg-sky-50 p-3 text-center">
            <p className="text-2xl font-bold text-sky-700">
              {summary.newCount}
            </p>
            <p className="text-xs font-medium text-sky-800">New</p>
          </div>
          <div className="rounded-xl bg-slate-100 p-3 text-center">
            <p className="text-2xl font-bold text-slate-800">
              {summary.learnedCount}/{summary.totalCount}
            </p>
            <p className="text-xs font-medium text-slate-600">Seen</p>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-xs text-slate-500">
            <span>Deck progress</span>
            <span className="font-medium text-slate-700">{progressPct}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-slate-900 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* CTA */}
        <div className="mt-5">
          {summary.queue.length > 0 ? (
            <button
              type="button"
              onClick={() => onStartReview(deck.id, summary.queue, items)}
              className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-slate-800 active:scale-[0.99]"
            >
              <Play className="h-4 w-4 fill-current" />
              Start Review ({summary.queue.length} cards)
            </button>
          ) : (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                All Caught Up Today!
              </div>
              <p className="text-xs text-emerald-700">
                No cards due right now. You can adjust your daily new card limit
                in Settings or wait for your next FSRS interval.
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
