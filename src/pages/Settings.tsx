import { useRef, useState, type ChangeEvent } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { downloadBackupFile, importBackupJson } from '../db/backup';
import {
  db,
  DEFAULT_SETTINGS,
  updateUserSettings,
  useDexieLiveQuery,
} from '../db/database';
import type { FuriganaMode } from '../types/curriculum';

export interface SettingsProps {
  hasLocalAI: boolean;
  models: string[];
  activeModel: string;
  isCheckingAI: boolean;
  onRefreshAI: () => Promise<void>;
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

export function Settings({
  hasLocalAI,
  models,
  activeModel,
  isCheckingAI,
  onRefreshAI,
}: SettingsProps) {
  const settings = useDexieLiveQuery(
    () => db.settings.get('user'),
    [],
    DEFAULT_SETTINGS,
  );
  const current = settings ?? DEFAULT_SETTINGS;

  const [showAdvancedAI, setShowAdvancedAI] = useState(false);
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFuriganaChange = (mode: FuriganaMode) => {
    void updateUserSettings({ showFurigana: mode });
  };

  const handleDailyLimitChange = (nextVal: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVal)));
    void updateUserSettings({ dailyNewCards: clamped });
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
              onClick={() => handleDailyLimitChange(current.dailyNewCards - 5)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-base font-semibold text-slate-700 hover:bg-slate-100"
              aria-label="Decrease daily new cards"
            >
              -
            </button>
            <input
              type="number"
              min={0}
              max={100}
              value={current.dailyNewCards}
              onChange={(e) => {
                const parsed = Number.parseInt(e.target.value, 10);
                if (!Number.isNaN(parsed)) {
                  handleDailyLimitChange(parsed);
                }
              }}
              className="h-9 w-16 rounded-lg border border-slate-200 text-center text-sm font-semibold text-slate-900"
            />
            <button
              type="button"
              onClick={() => handleDailyLimitChange(current.dailyNewCards + 5)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-base font-semibold text-slate-700 hover:bg-slate-100"
              aria-label="Increase daily new cards"
            >
              +
            </button>
          </div>
        </div>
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
