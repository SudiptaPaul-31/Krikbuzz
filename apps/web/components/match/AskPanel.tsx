'use client';
// The Ask tab (DESIGN.md Ask): one question at a time about this match, answered from its
// ball-by-ball data. A refusal looks like any other answer: calm, no warning icon.
import { TEXT_LIMITS } from '@krikbuzz/shared';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { useForcedState } from '@/lib/forced-state';
import { signOut, type Session } from '@/lib/session';
import { useCountdown } from '@/lib/use-countdown';
import type { MatchStore } from '@/stores/match-store';
import { Icon } from '../ui/Icon';

const SUGGESTIONS = ['Top scorer?', 'Run rate?', 'Last over?'];

interface Answer {
  question: string;
  answer: string;
  overs: string | null;
}

function useSpeech(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  useEffect(() => {
    setSupported(Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition));
  }, []);
  const listen = () => {
    const Recogniser = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recogniser) return;
    const r = new Recogniser();
    r.lang = 'en-IN';
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => onText(e.results[0][0].transcript);
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    setListening(true);
    r.start();
  };
  return { supported, listening, listen };
}

export function AskPanel({
  matchId,
  store,
  session,
}: {
  matchId: string;
  store: MatchStore;
  session: Session | null;
}) {
  const [question, setQuestion] = useState('');
  const [thinking, setThinking] = useState(false);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const wait = useCountdown(retryAt);
  const speech = useSpeech((t) => setQuestion(t));

  const ask = async (q: string) => {
    const text = q.trim();
    if (!session || !text || thinking || wait > 0) return;
    setThinking(true);
    setProblem(null);
    const r = await api<{ answer: string; asOfSeq: number }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      { method: 'POST', token: session.token, body: { question: text } },
    );
    setThinking(false);
    if (r.ok) {
      const ball = store.getSnapshot().balls.find((b) => b.seq === r.data.asOfSeq);
      setAnswers((a) => [
        { question: text, answer: r.data.answer, overs: ball?.score.overs ?? null },
        ...a.slice(0, 9),
      ]);
      setQuestion('');
    } else if (r.code === 'RATE_LIMITED') {
      setRetryAt(Date.now() + (r.retryAfter ?? 10) * 1000);
    } else if (r.status === 401) {
      signOut();
    } else if (r.code === 'VALIDATION_FAILED') {
      setProblem(r.message);
    } else {
      setProblem("Couldn't answer right now.");
    }
  };

  const forced = useForcedState();
  const shownThinking = forced === 'loading' || (thinking && !forced);
  const shownProblem = forced === 'error' ? "Couldn't answer right now." : forced ? null : problem;
  const shownAnswers = forced ? [] : answers;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(question);
  };

  if (!session && !forced) {
    return (
      <div className="flex flex-col gap-3 px-4 py-6 sm:px-6">
        <p>Sign in to ask about the match.</p>
        <Link
          href={`/login?next=${encodeURIComponent(`/match/${matchId}`)}`}
          className="type-title grid h-12 place-items-center rounded-control bg-accent px-5 font-semibold text-on-accent hover:brightness-95"
        >
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 px-4 py-4 sm:px-6">
      <form onSubmit={submit} aria-label="Ask about the match" className="flex flex-col gap-2">
        <label htmlFor="ask-input" className="type-small text-ink">
          Ask about this match
        </label>
        <div className="flex items-center gap-2">
          <input
            id="ask-input"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={TEXT_LIMITS.ASK_MAX}
            autoComplete="off"
            placeholder="Who is the top scorer?"
            aria-describedby="ask-status"
            className="h-12 min-w-0 flex-1 rounded-control border border-hairline bg-surface-2 px-3 text-ink placeholder:text-faint focus:border-accent focus:outline-none"
          />
          {speech.supported ? (
            <button
              type="button"
              aria-label="Ask by voice"
              title="Ask by voice"
              onClick={speech.listen}
              className={`grid size-12 place-items-center rounded-control border ${
                speech.listening
                  ? 'border-accent text-ink'
                  : 'border-hairline text-muted hover:text-ink'
              }`}
            >
              <Icon name="mic" />
            </button>
          ) : null}
          <button
            type="submit"
            disabled={!question.trim() || thinking || wait > 0}
            className="type-title h-12 rounded-control bg-accent px-5 font-semibold text-on-accent disabled:bg-surface-2 disabled:text-faint"
          >
            Ask
          </button>
        </div>
        <p id="ask-status" className="type-small text-muted" aria-live="polite">
          {speech.listening ? 'Listening…' : wait > 0 ? `Slow down, try again in ${wait} s` : null}
        </p>
      </form>

      {shownAnswers.length === 0 && !shownThinking ? (
        <ul className="flex flex-wrap gap-2" aria-label="Try asking">
          {SUGGESTIONS.map((s) => (
            <li key={s}>
              <button
                type="button"
                onClick={() => void ask(s)}
                className="h-11 rounded-full border border-hairline px-4 text-ink hover:bg-surface-2"
              >
                {s}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div aria-live="polite" className="flex flex-col gap-4">
        {shownThinking ? <Thinking /> : null}
        {shownProblem ? <p>{shownProblem}</p> : null}
        {shownAnswers.map((a, i) => (
          <article
            key={`${shownAnswers.length - i}`}
            className="flex flex-col gap-1 border-b border-hairline pb-4"
          >
            <h2 className="type-small text-muted">{a.question}</h2>
            <p>{a.answer}</p>
            {a.overs ? <p className="type-small text-muted">As of {a.overs} overs</p> : null}
          </article>
        ))}
      </div>
    </div>
  );
}

/** Three dots for three cycles, then a static line (DESIGN.md: nothing loops). */
function Thinking() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (tick >= 9) return;
    const t = setTimeout(() => setTick((n) => n + 1), 400);
    return () => clearTimeout(t);
  }, [tick]);
  return (
    <p className="text-muted" aria-label="Working on it">
      {tick >= 9 ? 'Working on it…' : '.'.repeat((tick % 3) + 1)}
    </p>
  );
}
