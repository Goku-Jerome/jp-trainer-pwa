import { useMemo, useState } from 'react';
import { ArrowLeft, Award } from 'lucide-react';
import { GrammarExplainDrawer } from '../components/ai/GrammarExplainDrawer';
import { MultipleChoice } from '../components/drills/MultipleChoice';
import { db, DEFAULT_SETTINGS, useDexieLiveQuery } from '../db/database';
import { previewIntervals, Rating, scheduleCard, type Grade } from '../db/fsrs';
import type { VocabItem } from '../types/curriculum';

export interface StudySessionProps {
  deckId: string;
  initialQueue: VocabItem[];
  pool: VocabItem[];
  hasLocalAI: boolean;
  activeModel: string;
  onExit: () => void;
}

interface SessionEntry {
  key: string;
  item: VocabItem;
  isRequeued: boolean;
}

export function StudySession({
  deckId,
  initialQueue,
  pool,
  hasLocalAI,
  activeModel,
  onExit,
}: StudySessionProps) {
  const [queue, setQueue] = useState<SessionEntry[]>(() =>
    initialQueue.map((item, idx) => ({
      key: `${item.id}-0-${idx}`,
      item,
      isRequeued: false,
    })),
  );
  const [completedCount, setCompletedCount] = useState(0);
  const [firstTryCorrect, setFirstTryCorrect] = useState(0);
  const [totalAttempts, setTotalAttempts] = useState(0);
  const [grammarItem, setGrammarItem] = useState<VocabItem | null>(null);

  const settings = useDexieLiveQuery(
    () => db.settings.get('user'),
    [],
    DEFAULT_SETTINGS,
  );
  const cardStates = useDexieLiveQuery(
    () => db.cardStates.where('deckId').equals(deckId).toArray(),
    [deckId],
    [],
  );

  const currentEntry = queue[0] ?? null;
  const currentCardState = useMemo(() => {
    if (!currentEntry) return undefined;
    return cardStates.find((c) => c.itemId === currentEntry.item.id);
  }, [cardStates, currentEntry]);

  const intervals = useMemo(
    () => previewIntervals(currentCardState?.fsrsCard),
    [currentCardState?.fsrsCard],
  );

  const handleRate = async (rating: Grade) => {
    if (!currentEntry) return;

    const now = new Date();
    const { card: nextFsrsCard, due } = scheduleCard(
      currentCardState?.fsrsCard,
      rating,
      now,
    );

    await db.transaction('rw', db.cardStates, db.reviewLogs, async () => {
      await db.cardStates.put({
        itemId: currentEntry.item.id,
        deckId,
        due,
        fsrsCard: nextFsrsCard,
      });
      await db.reviewLogs.add({
        itemId: currentEntry.item.id,
        rating,
        reviewedAt: now,
      });
    });

    setTotalAttempts((prev) => prev + 1);

    if (rating === Rating.Again) {
      setQueue((prev) => {
        const [, ...rest] = prev;
        return [
          ...rest,
          {
            key: `${currentEntry.item.id}-requeue-${Date.now()}`,
            item: currentEntry.item,
            isRequeued: true,
          },
        ];
      });
    } else {
      if (!currentEntry.isRequeued) {
        setFirstTryCorrect((prev) => prev + 1);
      }
      setCompletedCount((prev) => prev + 1);
      setQueue((prev) => prev.slice(1));
    }
  };

  const totalUnique = initialQueue.length;
  const progressPct =
    totalUnique > 0 ? Math.round((completedCount / totalUnique) * 100) : 100;

  if (!currentEntry) {
    const accuracy =
      totalAttempts > 0
        ? Math.round((firstTryCorrect / totalUnique) * 100)
        : 100;

    return (
      <div className="flex flex-col items-center gap-5 rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
          <Award className="h-8 w-8" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-slate-900">Session Complete!</h2>
          <p className="mt-1 text-sm text-slate-500">
            You cleared all {totalUnique} cards in this session.
          </p>
        </div>

        <div className="grid w-full max-w-xs grid-cols-2 gap-3">
          <div className="rounded-xl bg-slate-50 p-3">
            <p className="text-xl font-bold text-slate-900">{completedCount}</p>
            <p className="text-xs text-slate-500">Cards cleared</p>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <p className="text-xl font-bold text-slate-900">{accuracy}%</p>
            <p className="text-xs text-slate-500">First-try accuracy</p>
          </div>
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
          Exit
        </button>
        <div className="text-xs font-semibold text-slate-500">
          {completedCount} / {totalUnique} cleared
          {currentEntry.isRequeued && (
            <span className="ml-2 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
              Retry
            </span>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className="h-full rounded-full bg-indigo-600 transition-all duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Active Drill */}
      <MultipleChoice
        key={currentEntry.key}
        item={currentEntry.item}
        pool={pool}
        showFurigana={settings?.showFurigana ?? DEFAULT_SETTINGS.showFurigana}
        intervals={intervals}
        hasLocalAI={hasLocalAI}
        onExplainGrammar={(item) => setGrammarItem(item)}
        onRate={(rating) => void handleRate(rating)}
      />

      {hasLocalAI && (
        <GrammarExplainDrawer
          open={grammarItem !== null}
          item={grammarItem}
          activeModel={activeModel}
          onClose={() => setGrammarItem(null)}
        />
      )}
    </div>
  );
}
