import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, microToUsd } from '../api';
import { EmptyState, ErrorBox, PageHeader } from '../components/ui';
import { useApi } from '../hooks/useApi';
import type { PublicModel } from '../types';

interface Turn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  chargedMicro?: string;
  tokens?: number;
}

interface StoredThread {
  id: string;
  title: string;
  model: string;
  updatedAt: number;
  turns: Turn[];
}

const THREADS_KEY = 'gateway.playground.threads';
const MODEL_KEY = 'gateway.playground.model';
const MAX_THREADS = 20;

const SUGGESTIONS = [
  'Explain what an LLM gateway does in two sentences.',
  'Write a haiku about prepaid credits.',
  'Summarise the trade-offs of provider failover.',
];

function loadThreads(): StoredThread[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(THREADS_KEY) ?? '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is StoredThread => {
        const thread = entry as Partial<StoredThread>;
        return typeof thread?.id === 'string' && Array.isArray(thread?.turns);
      })
      .slice(0, MAX_THREADS);
  } catch {
    return [];
  }
}

function persistThreads(threads: StoredThread[]): void {
  try {
    localStorage.setItem(THREADS_KEY, JSON.stringify(threads.slice(0, MAX_THREADS)));
  } catch {
    // Quota or private mode: history is a convenience, never a failure path.
  }
}

export function PlaygroundPage() {
  const models = useApi<{ data: PublicModel[] }>('/public/models');
  const [model, setModel] = useState('');
  const [threads, setThreads] = useState<StoredThread[]>(() => loadThreads());
  const [threadId, setThreadId] = useState<string>(() => `thr_${Date.now()}`);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const available = models.data?.data ?? [];

  useEffect(() => {
    if (!model && available.length > 0) {
      const preferred = localStorage.getItem(MODEL_KEY);
      const match = available.find((entry) => entry.id === preferred);
      setModel(match?.id ?? available[0]!.id);
    }
  }, [available, model]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [turns, busy]);

  const totalCharged = useMemo(
    () => turns.reduce((sum, turn) => sum + Number(turn.chargedMicro ?? 0), 0),
    [turns],
  );

  // Persist the current thread once it has content; drop it again when cleared.
  useEffect(() => {
    if (turns.length === 0 || !model) return;
    const title = turns.find((turn) => turn.role === 'user')?.content.slice(0, 60) ?? 'Untitled';
    setThreads((current) => {
      const next = [
        { id: threadId, title, model, updatedAt: Date.now(), turns },
        ...current.filter((thread) => thread.id !== threadId),
      ].slice(0, MAX_THREADS);
      persistThreads(next);
      return next;
    });
  }, [turns, model, threadId]);

  const selectModel = (next: string) => {
    setModel(next);
    localStorage.setItem(MODEL_KEY, next);
  };

  const startNewThread = () => {
    abortRef.current?.abort();
    setThreadId(`thr_${Date.now()}`);
    setTurns([]);
    setError(null);
  };

  const openThread = (thread: StoredThread) => {
    abortRef.current?.abort();
    setThreadId(thread.id);
    setModel(thread.model);
    setTurns(thread.turns);
    setError(null);
  };

  const stop = () => {
    abortRef.current?.abort();
    setBusy(false);
    setStreaming(false);
  };

  const send = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const content = input.trim();
    if (!content || busy || !model) return;

    const userTurn: Turn = { id: `u_${Date.now()}`, role: 'user', content };
    const assistantId = `a_${Date.now()}`;
    const history = [...turns, userTurn];
    setTurns([...history, { id: assistantId, role: 'assistant', content: '' }]);
    setInput('');
    setBusy(true);
    setStreaming(false);
    setError(null);

    const controller = new AbortController();
    abortRef.current = controller;

    const append = (delta: string) =>
      setTurns((current) =>
        current.map((turn) =>
          turn.id === assistantId ? { ...turn, content: turn.content + delta } : turn,
        ),
      );

    try {
      const response = await fetch('/console/chat/completions', {
        method: 'POST',
        credentials: 'include',
        signal: controller.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: true,
          messages: history.map((turn) => ({ role: turn.role, content: turn.content })),
        }),
      });

      if (!response.ok) {
        const text = await response.text();
        const body = text ? JSON.parse(text) : undefined;
        throw { message: body?.error?.message ?? response.statusText };
      }

      setStreaming(true);
      const reader = response.body?.getReader();
      if (!reader) throw new Error('Streaming is unavailable in this browser');
      const decoder = new TextDecoder();
      let buffer = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          const data = block
            .split('\n')
            .filter((line) => line.startsWith('data: '))
            .map((line) => line.slice(6))
            .join('');
          if (!data || data === '[DONE]') continue;
          const chunk = JSON.parse(data) as {
            choices?: { delta?: { content?: string } }[];
            usage?: { total_tokens?: number };
            gateway?: { charged_micro?: string };
            error?: { message?: string };
          };
          if (chunk.error?.message) throw { message: chunk.error.message };
          const delta = chunk.choices?.[0]?.delta?.content;
          if (delta) append(delta);
          if (chunk.gateway?.charged_micro) {
            setTurns((current) =>
              current.map((turn) =>
                turn.id === assistantId
                  ? {
                      ...turn,
                      chargedMicro: chunk.gateway!.charged_micro,
                      tokens: chunk.usage?.total_tokens,
                    }
                  : turn,
              ),
            );
          }
        }
      }
    } catch (cause) {
      if (controller.signal.aborted) {
        setTurns((current) =>
          current.map((turn) =>
            turn.id === assistantId && turn.content.length > 0
              ? { ...turn, content: `${turn.content}\n\n[stopped]` }
              : turn,
          ),
        );
      } else {
        setError(errorMessage(cause, 'The request failed'));
        setTurns((current) => current.filter((turn) => turn.id !== assistantId || turn.content));
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
      setStreaming(false);
    }
  };

  const canSend = !busy && input.trim().length > 0 && Boolean(model);

  return (
    <div className="stack playground">
      <PageHeader
        eyebrow="Playground"
        title="Talk to a model"
        description="Requests stream from the same billing path as API traffic — the same ledger, metering and audit trail, without copying a key."
        actions={
          <div className="inline wrap">
            <label className="field-inline">
              Model
              <select
                value={model}
                onChange={(event) => selectModel(event.target.value)}
                disabled={available.length === 0}
              >
                {available.length === 0 && <option value="">No models</option>}
                {available.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.id}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="ghost" onClick={startNewThread} disabled={busy && !streaming}>
              New chat
            </button>
          </div>
        }
      />

      {models.error && <ErrorBox message={models.error} onRetry={models.reload} />}
      {error && <ErrorBox message={error} onRetry={() => void send()} />}

      <div className="playground-body">
        <section className="card chat-card" aria-label="Conversation">
          <div className="chat-thread" aria-live="polite">
            {turns.length === 0 ? (
              <div className="chat-empty">
                <EmptyState
                  title="Start a conversation"
                  hint="Pick a model above and send a message. Every turn shows what it cost."
                />
                <div className="suggestions">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      className="suggestion"
                      onClick={() => setInput(suggestion)}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <ol className="turns">
                {turns.map((turn) => (
                  <li key={turn.id} className={`turn turn-${turn.role}`}>
                    <span className="turn-role">{turn.role}</span>
                    <p className="turn-content">
                      {turn.content}
                      {busy && turn.id === turns.at(-1)?.id && !turn.chargedMicro && streaming && (
                        <span className="caret" aria-hidden="true" />
                      )}
                    </p>
                    {turn.chargedMicro && (
                      <span className="turn-meta muted small">
                        {turn.tokens} tokens · {microToUsd(turn.chargedMicro)} USD
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            )}
            <div ref={endRef} />
          </div>

          <form className="composer" onSubmit={send}>
            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  if (canSend) void send();
                }
              }}
              placeholder="Ask anything...  (Enter to send, Shift+Enter for a new line)"
              rows={3}
              disabled={available.length === 0}
              aria-label="Message"
            />
            <div className="composer-row">
              <span className="muted small">
                {turns.length > 0
                  ? `${turns.length} messages · ${microToUsd(String(totalCharged))} USD charged`
                  : 'Billed per token from your balance'}
              </span>
              {busy ? (
                <button className="ghost" type="button" onClick={stop}>
                  Stop
                </button>
              ) : (
                <button className="primary" type="submit" disabled={!canSend}>
                  Send
                </button>
              )}
            </div>
          </form>
        </section>

        <aside className="card history" aria-label="Recent chats">
          <div className="history-head">
            <h2>Recent</h2>
            <span className="muted small">{threads.length}</span>
          </div>
          {threads.length === 0 ? (
            <p className="muted small">Chats are kept in this browser only.</p>
          ) : (
            <ul className="history-list">
              {threads.map((thread) => (
                <li key={thread.id}>
                  <button
                    type="button"
                    className={`history-item${thread.id === threadId ? ' active' : ''}`}
                    onClick={() => openThread(thread)}
                  >
                    <span className="history-title">{thread.title}</span>
                    <span className="muted small">
                      {thread.model} · {new Date(thread.updatedAt).toLocaleDateString()}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
