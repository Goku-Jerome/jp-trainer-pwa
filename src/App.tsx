import { useState } from 'react';
import {
  BookOpen,
  GraduationCap,
  MessageCircle,
  Settings as SettingsIcon,
} from 'lucide-react';
import {
  db,
  DEFAULT_SETTINGS,
  useDexieLiveQuery,
  type CardStateRecord,
  type UserSettings,
} from './db/database';
import { useAutoUpdate } from './hooks/useAutoUpdate';
import { useLocalAI } from './hooks/useLocalAI';
import { Conversation } from './pages/Conversation';
import { Dashboard } from './pages/Dashboard';
import { Lessons } from './pages/Lessons';
import { Settings } from './pages/Settings';
import { StudySession } from './pages/StudySession';
import type { VocabItem } from './types/curriculum';

type ActiveTab = 'dashboard' | 'lessons' | 'conversation' | 'settings';

interface ActiveSessionState {
  pool: VocabItem[];
  initialCardStates: CardStateRecord[];
  initialSettings: UserSettings;
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [session, setSession] = useState<ActiveSessionState | null>(null);

  const { hasLocalAI, models, activeModel, isChecking, refresh } = useLocalAI();
  const autoUpdate = useAutoUpdate();
  const settings = useDexieLiveQuery(
    () => db.settings.get('user'),
    [],
    DEFAULT_SETTINGS,
  );

  return (
    <div className="min-h-screen bg-slate-50 pb-24 text-slate-900">
      <main className="mx-auto w-full max-w-xl px-4 pt-6">
        {session ? (
          <StudySession
            pool={session.pool}
            initialCardStates={session.initialCardStates}
            initialSettings={session.initialSettings}
            hasLocalAI={hasLocalAI}
            activeModel={activeModel}
            onExit={() => setSession(null)}
          />
        ) : activeTab === 'dashboard' ? (
          <Dashboard
            hasLocalAI={hasLocalAI}
            updateBanner={autoUpdate.updateBanner}
            isInstallingApp={autoUpdate.isInstallingApp}
            installProgress={autoUpdate.installProgress}
            installMessage={autoUpdate.installMessage}
            onDismissUpdateBanner={autoUpdate.dismissBanner}
            onApplyAppUpdate={autoUpdate.triggerAppUpdate}
            onStartReview={(pool, initialCardStates, initialSettings) =>
              setSession({ pool, initialCardStates, initialSettings })
            }
          />
        ) : activeTab === 'lessons' ? (
          <Lessons
            hasLocalAI={hasLocalAI}
            ollamaUrl={settings?.ollamaUrl ?? DEFAULT_SETTINGS.ollamaUrl}
            activeModel={activeModel}
          />
        ) : activeTab === 'conversation' ? (
          <Conversation
            hasLocalAI={hasLocalAI}
            ollamaUrl={settings?.ollamaUrl ?? DEFAULT_SETTINGS.ollamaUrl}
            activeModel={activeModel}
          />
        ) : (
          <Settings
            hasLocalAI={hasLocalAI}
            models={models}
            activeModel={activeModel}
            isCheckingAI={isChecking}
            onRefreshAI={refresh}
            autoUpdate={autoUpdate}
          />
        )}
      </main>

      {/* Bottom Navigation Bar (hidden during active drill session) */}
      {!session && (
        <nav
          aria-label="Primary navigation"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur"
        >
          <div className="mx-auto flex max-w-xl items-center justify-around px-2 py-2">
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className={`flex min-w-[68px] flex-col items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
                activeTab === 'dashboard'
                  ? 'text-indigo-600'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <BookOpen className="h-5 w-5" />
              Study
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('lessons')}
              className={`flex min-w-[68px] flex-col items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
                activeTab === 'lessons'
                  ? 'text-indigo-600'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <GraduationCap className="h-5 w-5" />
              Lessons
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('conversation')}
              className={`flex min-w-[68px] flex-col items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
                activeTab === 'conversation'
                  ? 'text-indigo-600'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <MessageCircle className="h-5 w-5" />
              Conversation
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`flex min-w-[68px] flex-col items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
                activeTab === 'settings'
                  ? 'text-indigo-600'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <SettingsIcon className="h-5 w-5" />
              Settings
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}

export default App;
