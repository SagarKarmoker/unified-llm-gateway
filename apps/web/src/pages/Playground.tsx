import { useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage } from '../api';
import { EmptyState, ErrorBox, PageHeader } from '../components/ui';
import { useApi } from '../hooks/useApi';
import type { PublicModel } from '../types';

interface ChatResponse {
  id: string;
  model: string;
  choices: { message: { role: 'assistant'; content: string } }[];
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  gateway: { request_id: string; charged_micro: string };
}

interface Turn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  chargedMicro?: string;
  tokens?: number;
}

const SUGGESTIONS = [
  'Explain what an LLM gateway does in two sentences.',
  'Write a haiku about prepaid credits.',
  'Summarise the trade-offs of provider failover.',
];

export function PlaygroundPage() {
  const models = useApi<{ data: PublicModel[] }>('/public/models');
  const [model, setModel] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const available = models.data?.data ?? [];

  useEffect(() => {
    if (!model && available.length > 0) {
      const preferred = localStorage.getItem('gateway.playground.model');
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

  const send = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const content = input.trim();
    if (!content || busy || !model) return;

    const userTurn: Turn = { id: `u_${Date.now()}`, role: 'user', content };
    const history = [...turns, userTurn];
    setTurns(history);
    setInput('');
    setBusy(true);
    setError(null);

    try {
      const response = await api<ChatResponse>('/console/chat/completions', {
        method: 'POST',
        body: JSON.stringify({
          model,
          messages: history.map((turn) => ({ role: turn.role, content: turn.content })),
        }),
      });
      setTurns((current) => [
        ...current,
        {
          id: response.id,
          role: 'assistant',
          content: response.choices[0]?.message.content ?? '',
          chargedMicro: response.gateway.charged_micro,
          tokens: response.usage.total_tokens,
        },
      ]);
    } catch (cause) {
      setError(errorMessage(cause, 'The request failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack playground">
      <PageHeader
        eyebrow="Playground"
        title="Talk to a model"
        description="Requests are billed to your prepaid balance exactly like API traffic — the same ledger, metering and audit trail, without copying a key."
        actions={
          <div className="inline wrap">
            <label className="field-inline">
              Model
              <select
                value={model}
                onChange={(event) => {
                  setModel(event.target.value);
                  localStorage.setItem('gateway.playground.model', event.target.value);
                }}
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
            <button
              type="button"
              className="ghost"
              onClick={() => setTurns([])}
              disabled={turns.length === 0 || busy}
            >
              Clear
            </button>
          </div>
        }
      />

      {models.error && <ErrorBox message={models.error} onRetry={models.reload} />}
      {error && <ErrorBox message={error} onRetry={() => void send()} />}

      <section className="card chat-card" aria-label="Conversation">
        <div className="chat-thread">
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
                  <p className="turn-content">{turn.content}</p>
                  {turn.chargedMicro && (
                    <span className="turn-meta muted small">
                      {turn.tokens} tokens · {(Number(turn.chargedMicro) / 1_000_000).toFixed(6)} USD
                    </span>
                  )}
                </li>
              ))}
              {busy && (
                <li className="turn turn-assistant">
                  <span className="turn-role">assistant</span>
                  <p className="turn-content muted">Thinking…</p>
                </li>
              )}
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
                void send();
              }
            }}
            placeholder="Ask anything…  (Enter to send, Shift+Enter for a new line)"
            rows={3}
            disabled={busy || available.length === 0}
            aria-label="Message"
          />
          <div className="composer-row">
            <span className="muted small">
              {turns.length > 0
                ? `${turns.length} messages · ${(totalCharged / 1_000_000).toFixed(6)} USD charged`
                : 'Billed per token from your balance'}
            </span>
            <button
              className="primary"
              type="submit"
              disabled={busy || !input.trim() || !model}
            >
              {busy ? 'Sending…' : 'Send'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
