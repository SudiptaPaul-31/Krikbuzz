'use client';
// The Chat tab (DESIGN.md Chat): plain rows, newest at the bottom, and a sticky composer with a
// counter, the 429 countdown and the 422 moderation line. Text is always rendered as text.
import { chatLength, TEXT_LIMITS, type ChatWireMessage } from '@krikbuzz/shared';
import Link from 'next/link';
import { GuestButton } from '@/components/auth/GuestButton';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { useForcedState } from '@/lib/forced-state';
import { signOut, type Session } from '@/lib/session';
import { useCountdown } from '@/lib/use-countdown';
import { useMatchView } from '@/lib/use-match-feed';
import type { ChatRow, MatchStore, MatchView } from '@/stores/match-store';
import { Icon } from '../ui/Icon';
import { EmojiPicker } from './EmojiPicker';

type ChatMessage = Omit<ChatWireMessage, 'type' | 'matchId'>;

const CATEGORY: Record<string, string> = {
  abuse: 'abusive language',
  hate: 'hateful language',
  sexual: 'sexual content',
  threat: 'threatening language',
  spam: 'looks like spam',
  pii: 'personal contact details',
  link: 'links are not allowed',
};

const selectChat = (v: MatchView) => v.chat;
const selectRemoved = (v: MatchView) => v.removed;

const time = (ts: number) =>
  new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function ChatPanel({
  matchId,
  store,
  session,
}: {
  matchId: string;
  store: MatchStore;
  session: Session | null;
}) {
  const live = useMatchView(store, selectChat);
  const removed = useMatchView(store, selectRemoved);
  const [history, setHistory] = useState<ChatMessage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const wait = useCountdown(retryAt);
  const mine = useRef(new Set<string>());
  const end = useRef<HTMLDivElement>(null);
  const base = `/api/matches/${encodeURIComponent(matchId)}/chat`;

  useEffect(() => {
    const ctrl = new AbortController();
    void api<{ messages: ChatMessage[] }>(`${base}?limit=50`, { signal: ctrl.signal }).then((r) => {
      if (ctrl.signal.aborted) return;
      if (r.ok) setHistory(r.data.messages.slice().reverse());
      else setFailed(true);
    });
    return () => ctrl.abort();
  }, [base]);

  const rows: ChatRow[] = useMemo(() => {
    const seen = new Set<string>();
    const out: ChatRow[] = [];
    for (const m of [...(history ?? []), ...live]) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      out.push({ type: 'chat', matchId, ...m, removed: removed.has(m.id) });
    }
    return out;
  }, [history, live, removed, matchId]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [rows.length]);

  const forced = useForcedState();
  const shownRows = forced ? [] : rows;
  const loading = forced === 'loading' || (history === null && !failed && !forced);
  // The network line is the one error the chat panel shows on its own (422 and 429 need a send).
  const networkLine = "Can't reach the server.";

  const length = chatLength(text.trim());
  const over = length > TEXT_LIMITS.CHAT_MAX;

  // An emoji goes in at the cursor (or replaces the selection), and the cursor moves past it.
  const input = useRef<HTMLInputElement>(null);
  const insert = (emoji: string) => {
    const el = input.current;
    const start = el?.selectionStart ?? text.length;
    const stop = el?.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(stop);
    if (chatLength(next.trim()) > TEXT_LIMITS.CHAT_MAX) return;
    setText(next);
    setBlocked(null);
    const caret = start + emoji.length;
    requestAnimationFrame(() => el?.setSelectionRange(caret, caret));
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!session || length === 0 || over || sending || wait > 0) return;
    setSending(true);
    setBlocked(null);
    setProblem(null);
    const r = await api<{ message: ChatMessage }>(base, {
      method: 'POST',
      token: session.token,
      body: { text },
    });
    setSending(false);
    if (r.ok) {
      mine.current.add(r.data.message.id);
      setText('');
      setHistory((h) => [...(h ?? []), r.data.message]);
      return;
    }
    if (r.code === 'MESSAGE_BLOCKED') {
      const category = String(r.details.category ?? '');
      setBlocked(`Message blocked: ${CATEGORY[category] ?? 'against the chat rules'}`);
    } else if (r.code === 'RATE_LIMITED') {
      setRetryAt(Date.now() + (r.retryAfter ?? 5) * 1000);
    } else if (r.status === 401) {
      signOut();
    } else {
      setProblem(r.message);
    }
  };

  return (
    <section aria-label="Fan chat" className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 px-4 sm:px-6 lg:overflow-y-auto">
        {loading ? (
          <ol aria-label="Loading chat">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="flex flex-col gap-1.5 border-b border-hairline py-3">
                <span className="h-3 w-20 rounded-chip bg-surface-2 animate-skeleton" />
                <span className="h-4 w-3/4 rounded-chip bg-surface-2 animate-skeleton" />
              </li>
            ))}
          </ol>
        ) : shownRows.length === 0 ? (
          <p className="py-6">
            {forced === 'error' || (failed && !forced) ? networkLine : 'Say hi to the fans.'}
          </p>
        ) : (
          <ol aria-label="Messages">
            {shownRows.map((m) => (
              <li
                key={m.id}
                className={`flex flex-col gap-0.5 border-b border-hairline py-2.5 ${
                  mine.current.has(m.id) ? 'border-l-2 border-l-accent pl-3' : ''
                }`}
              >
                {m.removed ? (
                  <p className="type-small italic text-muted">Message removed by moderation</p>
                ) : (
                  <>
                    <p className="flex items-baseline justify-between gap-2">
                      <span className="type-small font-semibold text-ink">{m.user.name}</span>
                      <time
                        className="type-small text-muted"
                        dateTime={new Date(m.ts).toISOString()}
                      >
                        {time(m.ts)}
                      </time>
                    </p>
                    <p className="break-words">{m.text}</p>
                  </>
                )}
              </li>
            ))}
          </ol>
        )}
        <div ref={end} />
      </div>

      <div className="sticky bottom-0 border-t border-hairline bg-surface px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] sm:px-6">
        {session ? (
          <form
            onSubmit={(e) => void send(e)}
            aria-label="Send a message"
            className="flex flex-col gap-2"
          >
            <div className="flex items-center gap-2">
              <label htmlFor="chat-input" className="sr-only">
                Message
              </label>
              <input
                ref={input}
                id="chat-input"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setBlocked(null);
                }}
                maxLength={TEXT_LIMITS.CHAT_MAX * 2}
                autoComplete="off"
                placeholder="Say something about the game"
                aria-describedby="chat-count chat-status"
                className="h-11 min-w-0 flex-1 rounded-control border border-hairline bg-surface-2 px-3 text-ink placeholder:text-faint focus:border-accent focus:outline-none"
              />
              <EmojiPicker onPick={insert} disabled={wait > 0} />
              <button
                type="submit"
                aria-label="Send message"
                title="Send message"
                disabled={length === 0 || over || sending || wait > 0}
                className={`grid size-12 place-items-center rounded-control transition-transform active:scale-[0.94] ${
                  length > 0 && !over && !sending && wait === 0
                    ? 'bg-accent text-on-accent'
                    : 'text-faint'
                }`}
              >
                <Icon name="send" />
              </button>
            </div>
            <div className="flex justify-between gap-2">
              <p id="chat-status" className="type-small" aria-live="polite">
                {wait > 0 ? (
                  <span className="text-muted">Slow down, try again in {wait} s</span>
                ) : blocked ? (
                  <span className="border-l-2 border-wicket pl-2">{blocked}</span>
                ) : problem ? (
                  <span className="text-muted">{problem}</span>
                ) : null}
              </p>
              <span
                id="chat-count"
                className={`type-small ${length > TEXT_LIMITS.CHAT_MAX - 10 ? 'text-wicket' : 'text-muted'}`}
              >
                {length}/{TEXT_LIMITS.CHAT_MAX}
              </span>
            </div>
          </form>
        ) : (
          <p className="flex h-12 items-center">
            <GuestButton variant="link" label="Join as a guest" />
            <span className="text-muted">&nbsp;or&nbsp;</span>
            <Link
              href={`/login?next=${encodeURIComponent(`/match/${matchId}`)}`}
              className="text-ink underline"
            >
              sign in
            </Link>
            <span className="text-muted">&nbsp;to chat.</span>
          </p>
        )}
      </div>
    </section>
  );
}
