import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { downloadBackupFile, importBackupJson } from '../db/backup';
import { AudioButton } from '../components/AudioButton';
import {
  db,
  DEFAULT_SETTINGS,
  updateUserSettings,
  useDexieLiveQueryState,
} from '../db/database';
import {
  DEFAULT_ADAPTIVE_PROFILE,
  JLPT_LEVELS,
  setManualAdaptiveLevel,
} from '../engine/adaptiveEngine';
import {
  getMasteryDashboardSummary,
  swapCohortUnstartedToLevel,
  syncDailyCohort,
} from '../engine/masteryEngine';
import { loadAllDecks, subscribeDeckChanges } from '../engine/sessionManager';
import { useAudio } from '../hooks/useAudio';
import type { AutoUpdateState } from '../hooks/useAutoUpdate';
import type { FuriganaMode, JlptLevel, VocabItem } from '../types/curriculum';

export interface SettingsProps {
  hasLocalAI: boolean;
  models: string[];
  activeModel: string;
  isCheckingAI: boolean;
  onRefreshAI: () => Promise<void>;
  autoUpdate: AutoUpdateState;
}

const FURIGANA_OPTIONS: Array<{
  value: FuriganaMode;
  label: string;
  description: string;
}> = [
  {
    value: 'always',
    label: 'Always',
    description: 'Show furigana above kanji on every card.',
  },
  {
    value: 'on-error',
    label: 'On Error',
    description: 'Hide furigana until you miss a card.',
  },
  {
    value: 'never',
    label: 'Never',
    description: 'Kanji only — no reading hints.',
  },
];

const SPEECH_RATE_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0.75, label: 'Slow · 0.75×' },
  { value: 1.0, label: 'Normal · 1.0×' },
  { value: 1.15, label: 'Fast · 1.15×' },
];

const DAILY_LIMIT_PRESETS = [5, 10, 15, 25, 50] as const;

export function Settings({
  hasLocalAI,
  models,
  activeModel,
  isCheckingAI,
  onRefreshAI,
  autoUpdate,
}: SettingsProps) {
  const { data: settings, isLoaded: isSettingsLoaded } =
    useDexieLiveQueryState(
      () => db.settings.get('user'),
      [],
      DEFAULT_SETTINGS,
    );
  const current = settings ?? DEFAULT_SETTINGS;
  const {
    play: playAudio,
    stop: stopAudio,
    playingId,
    isSupported: isAudioSupported,
    hasJapaneseVoice,
    activeVoiceName,
  } = useAudio();
  const useBrowserTts = current.useBrowserTts ?? DEFAULT_SETTINGS.useBrowserTts;

  const [showAdvancedAI, setShowAdvancedAI] = useState(false);
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [repoDraft, setRepoDraft] = useState<string | null>(null);
  const [branchDraft, setBranchDraft] = useState<string | null>(null);
  const [dailyLimitDraft, setDailyLimitDraft] = useState<string | null>(null);
  const [allItems, setAllItems] = useState<VocabItem[]>([]);
  const [backupMessage, setBackupMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { data: cardStates, isLoaded: isCardStatesLoaded } =
    useDexieLiveQueryState(() => db.cardStates.toArray(), [], []);

  const isHydrated =
    isSettingsLoaded &&
    isCardStatesLoaded &&
    settings !== undefined &&
    allItems.length > 0;

  useEffect(() => {
    let active = true;
    const fetchDecks = () => {
      loadAllDecks()
        .then((loaded) => {
          if (active) setAllItems(loaded);
        })
        .catch(() => {
          // Ignore if decks fail to load in offline check
        });
    };

    fetchDecks();
    const unsubscribe = subscribeDeckChanges(fetchDecks);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const adaptive = current.adaptive ?? DEFAULT_ADAPTIVE_PROFILE;

  const cardStateMap = useMemo(() => {
    const map = new Map<string, (typeof cardStates)[number]>();
    for (const cs of cardStates) {
      map.set(cs.itemId, cs);
    }
    return map;
  }, [cardStates]);

  const liveQuotaSummary = useMemo(
    () =>
      getMasteryDashboardSummary(
        allItems,
        cardStates,
        current.dailyCohort,
        current.dailyNewCards,
        adaptive,
      ),
    [allItems, cardStates, current.dailyCohort, current.dailyNewCards, adaptive],
  );

  const learnedItemIds = useMemo(
    () => new Set(cardStates.map((c) => c.itemId)),
    [cardStates],
  );

  const handleFuriganaChange = (mode: FuriganaMode) => {
    void updateUserSettings({ showFurigana: mode });
  };

  const applyDailyLimit = (clamped: number) => {
    if (isHydrated) {
      const nextCohort = syncDailyCohort(
        current.dailyCohort,
        allItems,
        cardStateMap,
        clamped,
        adaptive,
      );
      void updateUserSettings({
        dailyNewCards: clamped,
        dailyCohort: nextCohort,
      });
    } else {
      void updateUserSettings({ dailyNewCards: clamped });
    }
  };

  const handleDailyLimitChange = (nextVal: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVal)));
    setDailyLimitDraft(null);
    applyDailyLimit(clamped);
  };

  const handleDailyLimitInputChange = (raw: string) => {
    setDailyLimitDraft(raw);
    if (raw.trim() === '') return;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isNaN(parsed)) {
      const clamped = Math.max(0, Math.min(100, Math.round(parsed)));
      applyDailyLimit(clamped);
    }
  };

  const commitDailyLimitDraft = () => {
    if (dailyLimitDraft === null) return;
    const trimmed = dailyLimitDraft.trim();
    if (trimmed === '') {
      setDailyLimitDraft(null);
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isNaN(parsed)) {
      handleDailyLimitChange(parsed);
    } else {
      setDailyLimitDraft(null);
    }
  };

  const handleManualLevelSelect = (level: JlptLevel) => {
    const nextAdaptive = setManualAdaptiveLevel(
      adaptive,
      level,
      allItems,
      learnedItemIds,
    );
    if (!isHydrated) {
      void updateUserSettings({ adaptive: nextAdaptive });
      return;
    }
    const baseCohort =
      current.dailyCohort ??
      syncDailyCohort(
        null,
        allItems,
        cardStateMap,
        current.dailyNewCards,
        nextAdaptive,
      );
    const nextCohort = swapCohortUnstartedToLevel(
      baseCohort,
      level,
      allItems,
      cardStateMap,
      nextAdaptive,
    );
    void updateUserSettings({
      adaptive: nextAdaptive,
      dailyCohort: nextCohort,
    });
  };

  const handleExport = async () => {
    try {
      await downloadBackupFile();
      setBackupMessage({
        type: 'success',
        text: 'Exported progress JSON file.',
      });
    } catch (err: unknown) {
      setBackupMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Export failed.',
      });
    }
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const result = await importBackupJson(text);
      setBackupMessage({
        type: 'success',
        text: `Imported ${result.cardsImported} cards and ${result.logsImported} review logs.`,
      });
    } catch (err: unknown) {
      setBackupMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Import failed.',
      });
    } finally {
      event.target.value = '';
    }
  };

  const effectiveUrl = urlDraft ?? current.ollamaUrl;

  const handleSaveOllamaUrl = async () => {
    const trimmed = effectiveUrl.trim() || DEFAULT_SETTINGS.ollamaUrl;
    setUrlDraft(null);
    await updateUserSettings({ ollamaUrl: trimmed });
    await onRefreshAI();
  };

  const effectiveRepo = repoDraft ?? autoUpdate.repoUpdate.repo;
  const effectiveBranch = branchDraft ?? autoUpdate.repoUpdate.branch;

  const saveRepoTarget = async () => {
    const trimmedRepo = effectiveRepo.trim() || autoUpdate.repoUpdate.repo;
    const trimmedBranch =
      effectiveBranch.trim() || autoUpdate.repoUpdate.branch;
    setRepoDraft(null);
    setBranchDraft(null);
    await updateUserSettings({
      repoUpdate: {
        ...autoUpdate.repoUpdate,
        repo: trimmedRepo,
        branch: trimmedBranch,
      },
    });
  };

  const handleScanWordLists = async () => {
    await saveRepoTarget();
    await autoUpdate.checkNow(false);
  };

  const handleScanAppUpdates = async () => {
    await saveRepoTarget();
    await autoUpdate.checkAppNow(false);
  };

  const aiSectionVisible = hasLocalAI || showAdvancedAI;

  return (
    <div className="flex flex-col gap-5">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
          Preferences
        </p>
        <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">
          Settings
        </h1>
      </header>

      {/* Furigana Mode */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">
          Furigana Display
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Control when hiragana readings appear above kanji.
        </p>

        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {FURIGANA_OPTIONS.map((opt) => {
            const active = current.showFurigana === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleFuriganaChange(opt.value)}
                className={`rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                <div className="text-sm font-semibold">{opt.label}</div>
                <div
                  className={`mt-0.5 text-xs ${
                    active ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {opt.description}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Audio & Speech */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">
          Audio &amp; Speech
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Control Japanese pronunciation speed and flashcard auto-play.
        </p>

        <div className="mt-3 space-y-4">
          <div>
            <p className="text-xs font-medium text-slate-700">Playback Speed</p>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {SPEECH_RATE_OPTIONS.map((opt) => {
                const active = Math.abs(current.speechRate - opt.value) < 0.01;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      void updateUserSettings({ speechRate: opt.value })
                    }
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-3">
            <div>
              <p className="text-sm font-medium text-slate-900">
                Auto-play Flashcard Audio
              </p>
              <p className="text-xs text-slate-500">
                Automatically speak each flashcard word when it appears.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={current.autoPlayAudio}
              onClick={() =>
                void updateUserSettings({
                  autoPlayAudio: !current.autoPlayAudio,
                })
              }
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition ${
                current.autoPlayAudio ? 'bg-indigo-600' : 'bg-slate-200'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                  current.autoPlayAudio ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-3">
            <div>
              <p className="text-sm font-medium text-slate-900">
                Prefer Chromium / Browser TTS
              </p>
              <p className="text-xs text-slate-500">
                Use your browser&apos;s default Japanese TTS voice when
                available, falling back to built-in audio files.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={useBrowserTts}
              onClick={() =>
                void updateUserSettings({
                  useBrowserTts: !useBrowserTts,
                })
              }
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition ${
                useBrowserTts ? 'bg-indigo-600' : 'bg-slate-200'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                  useBrowserTts ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-3">
            <span className="text-xs font-medium text-slate-700">
              Test Japanese Audio
            </span>
            <AudioButton
              size="sm"
              variant="normal"
              label="Test Voice"
              disabled={!isAudioSupported}
              isPlaying={playingId === 'settings-test'}
              ariaLabel="Test Japanese audio playback"
              onClick={() =>
                playingId === 'settings-test'
                  ? stopAudio()
                  : playAudio('こんにちは、日本語の音声テストです。', {
                      rate: current.speechRate,
                      id: 'settings-test',
                    })
              }
            />
          </div>

          {!isAudioSupported ? (
            <p className="text-xs text-slate-500">
              Browser audio playback is not available in this environment.
            </p>
          ) : useBrowserTts && activeVoiceName ? (
            <p className="text-xs text-slate-500">
              Active browser voice:{' '}
              <span className="font-medium text-slate-700">
                {activeVoiceName}
              </span>
            </p>
          ) : !useBrowserTts ? (
            <p className="text-xs text-slate-500">
              Using built-in audio files when available.
            </p>
          ) : (
            !hasJapaneseVoice && (
              <p className="text-xs text-slate-500">
                Tip: If speech sounds silent or accented, installing a Japanese
                system voice or using Edge/Chrome provides the clearest ja-JP
                pronunciation.
              </p>
            )
          )}
        </div>
      </section>

      {/* Daily New Cards */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Daily New Cards
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Maximum unseen cards introduced per day (0–100).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleDailyLimitChange(current.dailyNewCards - 1)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-base font-semibold text-slate-700 hover:bg-slate-100"
              aria-label="Decrease daily new cards"
            >
              -
            </button>
            <input
              type="number"
              min={0}
              max={100}
              value={dailyLimitDraft ?? String(current.dailyNewCards)}
              onChange={(e) => handleDailyLimitInputChange(e.target.value)}
              onBlur={commitDailyLimitDraft}
              className="h-9 w-16 rounded-lg border border-slate-200 text-center text-sm font-semibold text-slate-900"
            />
            <button
              type="button"
              onClick={() => handleDailyLimitChange(current.dailyNewCards + 1)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-base font-semibold text-slate-700 hover:bg-slate-100"
              aria-label="Increase daily new cards"
            >
              +
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {DAILY_LIMIT_PRESETS.map((preset) => {
            const active = current.dailyNewCards === preset;
            return (
              <button
                key={preset}
                type="button"
                onClick={() => handleDailyLimitChange(preset)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {preset}/day
              </button>
            );
          })}
        </div>

        {isHydrated && (
          <p className="mt-2.5 text-xs text-slate-500">
            Today: {liveQuotaSummary.dailyMasteredCount} /{' '}
            {liveQuotaSummary.dailyTotal} daily words mastered (
            {liveQuotaSummary.dailyUnmasteredCount} in progress ·{' '}
            {liveQuotaSummary.unseenRemainingCount} unseen left).
          </p>
        )}
      </section>

      {/* Adaptive Difficulty */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Adaptive Difficulty
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Fast-track past easy JLPT levels and sneak skipped words back in
              periodically.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={adaptive.enabled}
            aria-label="Toggle adaptive difficulty"
            onClick={() =>
              void updateUserSettings({
                adaptive: { ...adaptive, enabled: !adaptive.enabled },
              })
            }
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition ${
              adaptive.enabled ? 'bg-indigo-600' : 'bg-slate-200'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                adaptive.enabled ? 'translate-x-5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        {adaptive.enabled && (
          <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
            <div>
              <p className="text-xs font-medium text-slate-700">
                Current Focus Level
              </p>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {JLPT_LEVELS.map((lvl) => {
                  const active = adaptive.currentLevel === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => handleManualLevelSelect(lvl)}
                      className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                        active
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {lvl}
                    </button>
                  );
                })}
              </div>
            </div>

            <p className="text-xs text-slate-500">
              {liveQuotaSummary.skippedCount} skipped easier words queued for
              periodic spot-checks.
            </p>
          </div>
        )}
      </section>

      {/* Export / Import JSON */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">
          Backup &amp; Cross-Device Sync
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Export your FSRS card states, review logs, and settings to JSON or
          restore from a backup file.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => void handleExport()}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            Export Progress (JSON)
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <Upload className="h-4 w-4" />
            Import Progress (JSON)
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleImportFile(e)}
            className="hidden"
          />
        </div>

        {backupMessage && (
          <p
            className={`mt-3 rounded-lg px-3 py-2 text-xs font-medium ${
              backupMessage.type === 'success'
                ? 'bg-emerald-50 text-emerald-800'
                : 'bg-rose-50 text-rose-800'
            }`}
          >
            {backupMessage.text}
          </p>
        )}
      </section>

      {/* Updates (Word Lists & App) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Updates (Word Lists &amp; App)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Auto-downloads word list updates and scans GitHub for app
              features &amp; bug fixes (works in browser &amp; Electron).
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoUpdate.repoUpdate.enabled}
            aria-label="Toggle automatic GitHub updates"
            onClick={() =>
              void updateUserSettings({
                repoUpdate: {
                  ...autoUpdate.repoUpdate,
                  enabled: !autoUpdate.repoUpdate.enabled,
                },
              })
            }
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition ${
              autoUpdate.repoUpdate.enabled ? 'bg-indigo-600' : 'bg-slate-200'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                autoUpdate.repoUpdate.enabled
                  ? 'translate-x-5'
                  : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label
                htmlFor="github-repo"
                className="block text-xs font-medium text-slate-700"
              >
                GitHub Repo
              </label>
              <input
                id="github-repo"
                type="text"
                value={effectiveRepo}
                onChange={(e) => setRepoDraft(e.target.value)}
                placeholder="Goku-Jerome/jp-trainer-pwa"
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-3 text-xs text-slate-900"
              />
            </div>
            <div>
              <label
                htmlFor="github-branch"
                className="block text-xs font-medium text-slate-700"
              >
                Branch
              </label>
              <input
                id="github-branch"
                type="text"
                value={effectiveBranch}
                onChange={(e) => setBranchDraft(e.target.value)}
                placeholder="main"
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-3 text-xs text-slate-900"
              />
            </div>
          </div>

          <div className="text-xs text-slate-500">
            <span>App v{autoUpdate.appVersion}</span>
            {autoUpdate.repoUpdate.lastCheckedAt && (
              <span>
                {' '}
                · Last checked{' '}
                {new Date(
                  autoUpdate.repoUpdate.lastCheckedAt,
                ).toLocaleString()}
              </span>
            )}
          </div>

          {/* Word Lists Sub-row */}
          <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-slate-800">
                  Word Lists (public/data/*.json)
                </p>
                <p className="text-[11px] text-slate-500">
                  {autoUpdate.lastResult
                    ? autoUpdate.lastResult.message
                    : 'Downloads changed JLPT decks automatically.'}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {autoUpdate.cachedDeckCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void autoUpdate.resetCachedDecks()}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  disabled={autoUpdate.isCheckingData}
                  onClick={() => void handleScanWordLists()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${autoUpdate.isCheckingData ? 'animate-spin' : ''}`}
                  />
                  Scan Word Lists
                </button>
              </div>
            </div>
          </div>

          {/* App Code Sub-row */}
          <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-slate-800">
                  App Code (Features &amp; Bug Fixes)
                </p>
                <p className="text-[11px] text-slate-500">
                  {autoUpdate.appUpdateResult
                    ? autoUpdate.appUpdateResult.message
                    : `Installed v${autoUpdate.appVersion}`}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={
                    autoUpdate.isCheckingApp || autoUpdate.isInstallingApp
                  }
                  onClick={() => void handleScanAppUpdates()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${autoUpdate.isCheckingApp ? 'animate-spin' : ''}`}
                  />
                  Scan App Updates
                </button>
                {autoUpdate.appUpdateResult?.hasAppUpdate && (
                  <button
                    type="button"
                    disabled={autoUpdate.isInstallingApp}
                    onClick={() => void autoUpdate.triggerAppUpdate()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {autoUpdate.isInstallingApp
                      ? 'Installing…'
                      : 'Update App'}
                  </button>
                )}
              </div>
            </div>

            {autoUpdate.isInstallingApp &&
              autoUpdate.installProgress !== null && (
                <div className="mt-2.5 space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all duration-200"
                      style={{ width: `${autoUpdate.installProgress}%` }}
                    />
                  </div>
                </div>
              )}

            {autoUpdate.installMessage && (
              <p className="mt-2 text-[11px] text-slate-600">
                {autoUpdate.installMessage}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* PC Local AI (Hidden behind Advanced toggle when unreachable) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        {!hasLocalAI ? (
          <button
            type="button"
            onClick={() => setShowAdvancedAI((prev) => !prev)}
            className="flex w-full items-center justify-between text-left"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-800">
                Advanced / PC Local AI
              </h2>
              <p className="text-xs text-slate-500">
                Optional Ollama server configuration for desktop users.
              </p>
            </div>
            {showAdvancedAI ? (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-500" />
            )}
          </button>
        ) : (
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Local AI (Ollama)
            </h2>
            <p className="mt-0.5 text-xs text-emerald-700">
              Connected to local Ollama server.
            </p>
          </div>
        )}

        {aiSectionVisible && (
          <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4">
            <div>
              <label
                htmlFor="ollama-url"
                className="block text-xs font-medium text-slate-700"
              >
                Ollama URL
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  id="ollama-url"
                  type="url"
                  value={effectiveUrl}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  className="h-10 flex-1 rounded-lg border border-slate-200 px-3 text-sm text-slate-900"
                  placeholder="http://localhost:11434"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveOllamaUrl()}
                  disabled={isCheckingAI}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isCheckingAI ? 'animate-spin' : ''}`}
                  />
                  Check
                </button>
              </div>
            </div>

            {hasLocalAI && models.length > 0 && (
              <div>
                <label
                  htmlFor="ollama-model"
                  className="block text-xs font-medium text-slate-700"
                >
                  Model
                </label>
                <select
                  id="ollama-model"
                  value={activeModel}
                  onChange={(e) =>
                    void updateUserSettings({ ollamaModel: e.target.value })
                  }
                  className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900"
                >
                  {models.map((modelName) => (
                    <option key={modelName} value={modelName}>
                      {modelName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!hasLocalAI && (
              <p className="text-xs text-slate-500">
                Status: No local Ollama server detected at this URL. Mobile and
                offline study continue normally.
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
