import { Bot, MessageSquare } from 'lucide-react';

export interface ConversationProps {
  ollamaUrl: string;
  activeModel: string;
}

export function Conversation({ ollamaUrl, activeModel }: ConversationProps) {
  return (
    <div className="flex flex-col gap-5">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-emerald-600">
          PC Local AI Mode
        </p>
        <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">
          Conversation Tutor
        </h1>
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
            <Bot className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Ollama Connected
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              Endpoint: <code className="text-xs">{ollamaUrl}</code>
            </p>
            <p className="text-sm text-slate-600">
              Active model:{' '}
              <span className="font-semibold text-slate-900">
                {activeModel || 'Auto-detect'}
              </span>
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-start gap-3 rounded-xl bg-slate-50 p-4">
          <MessageSquare className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600" />
          <div className="text-sm text-slate-600">
            <p className="font-medium text-slate-800">
              Phase 3 Travel Roleplay Stub
            </p>
            <p className="mt-1">
              Interactive streaming travel roleplay scenarios seeded with your
              recently studied N5–N3 vocabulary will be unlocked here in Phase
              3.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
