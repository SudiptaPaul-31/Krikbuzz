'use client';
// The Ask tab (DESIGN.md Ask): one question at a time about this match, answered from its
// ball-by-ball data. A refusal looks like any other answer: calm, no warning icon.
import { TEXT_LIMITS } from '@krikbuzz/shared';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { useForcedState } from '@/lib/forced-state';
import { signOut, type Session } from '@/lib/session';
import { useCountdown } from '@/lib/use-countdown';
import { browserVoice, type Voice } from '@/lib/voice';
import type { MatchStore } from '@/stores/match-store';
import { Icon } from '../ui/Icon';

const SUGGESTIONS = ['Top scorer?', 'Run rate?', 'Last over?'];
/** Shown signed out: questions the tools can answer (AGENTS.md §5.4). */
const EXAMPLES = [
  'Who is the top scorer so far?',
  'How many runs came off the last over?',
  'What run rate do they need now?',
  'How many sixes have been hit this innings?',
];

interface Answer {
  question: string;
  answer: string;
  overs: string | null;
}

/**
 * Voice Ask (FEATURES F18): the mic is shown only where the browser can listen; what it hears is
 * asked straight away, and that question's answer is read aloud where the browser can speak.
 */
function useVoice(onQuestion: (text: string) => void) {
  const [voice, setVoice] = useState<Voice | null>(null);
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const latest = useRef(onQuestion);
  latest.current = onQuestion;

  useEffect(() => {
    const v = browserVoice();
    setVoice(v);
    return () => {
      stop.current?.();
      v.stopSpeaking();
    };
  }, []);

  const toggle = () => {
    if (!voice) return;
    if (listening) {
      stop.current?.();
      return;
    }
    setProblem(null);
    setListening(true);
    stop.current = voice.listen({
      onText: (text) => latest.current(text),
      onError: setProblem,
      onEnd: () => {
        stop.current = null;
        setListening(false);
      },
    });
  };

  return {
    supported: voice?.canListen ?? false,
    listening,
    problem,
    toggle,
    speak: (text: string) => voice?.speak(text),
  };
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
  const speech = useVoice((text) => {
    setQuestion(text);
    void ask(text, true);
  });

  const ask = async (q: string, spoken = false) => {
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
      if (spoken) speech.speak(r.data.answer);
    } else if (r.code === 'RATE_LIMITED') {
      setRetryAt(Date.now() + (r.retryAfter ?? 10) * 1000);
    } else if (r.status === 401) {
      signOut();
    } else if (r.code === 'VALIDATION_FAILED') {
      setProblem(r.message);
    } else {
      setProblem("Couldn't answer right now.");
      if (spoken) speech.speak("Couldn't answer right now.");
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
      // Signed out: what Ask does and the kind of thing to ask, then the way in.
      <div className="flex flex-col gap-5 px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-1">
          <h2 className="type-title">Ask the scorebook</h2>
          <p className="text-muted">
            Questions about this match, typed or spoken, answered from its ball-by-ball record as of
            the latest ball.
          </p>
        </div>
        <ul aria-label="Questions you can ask" className="flex flex-col">
          {EXAMPLES.map((q) => (
            <li key={q} className="border-b border-hairline py-3">
              {q}
            </li>
          ))}
        </ul>
        <p>Sign in to ask your own.</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link
            href={`/login?next=${encodeURIComponent(`/match/${matchId}`)}`}
            className="type-title grid h-12 flex-1 place-items-center rounded-control bg-accent px-5 font-semibold text-on-accent transition-transform hover:brightness-95 active:scale-[0.98]"
          >
            Sign in
          </Link>
          <Link
            href={`/signup?next=${encodeURIComponent(`/match/${matchId}`)}`}
            className="type-small flex h-11 items-center text-ink underline"
          >
            Create an account
          </Link>
        </div>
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
              aria-label={speech.listening ? 'Stop listening' : 'Ask by voice'}
              title={speech.listening ? 'Stop listening' : 'Ask by voice'}
              aria-pressed={speech.listening}
              onClick={speech.toggle}
              disabled={!session || thinking || wait > 0}
              className={`grid size-12 place-items-center rounded-control border ${
                speech.listening
                  ? 'border-accent text-ink'
                  : 'border-hairline text-muted hover:text-ink'
              } disabled:opacity-40`}
            >
              <Icon name="mic" />
            </button>
          ) : null}
          <button
            type="submit"
            disabled={!question.trim() || thinking || wait > 0}
            className="type-title h-12 rounded-control bg-accent px-5 font-semibold text-on-accent transition-transform active:scale-[0.98] disabled:bg-surface-2 disabled:text-muted"
          >
            Ask
          </button>
        </div>
        <p id="ask-status" className="type-small text-muted" aria-live="polite">
          {speech.listening
            ? 'Listening…'
            : wait > 0
              ? `Slow down, try again in ${wait} s`
              : speech.problem}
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
