// Record and replay for the AI evals (TESTING §7.1): a ClaudeClient for one eval case that, live,
// calls Claude and keeps each response (or the error kind) under `<suite>/<case>#<n>`, and in
// replay serves those recordings back without a network call. Recordings hold the response body
// only (content, stop reason, usage, model): never request headers or keys.
import { SdkErrors, type ClaudeClient, type ClaudeMessage } from '../ai/llm.js';

export type ErrorKind = 'timeout' | 'rate_limited' | 'server' | 'auth' | 'connection' | 'other';
export type Recorded = { response: ClaudeMessage; ms: number } | { error: ErrorKind; ms: number };
export type Recordings = Record<string, Recorded>;

export interface CallLog {
  key: string;
  agent: string;
  ms: number;
  ok: boolean;
  usage?: ClaudeMessage['usage'];
  servedBy?: string;
  /** Replay found no recording for this call. */
  missing?: boolean;
  error?: ErrorKind;
}

/** Raised in replay when a case has no recording: the run reports it instead of guessing. */
export class MissingRecording extends Error {
  constructor(readonly key: string) {
    super(`No recording for ${key}. Run a live eval with --record first.`);
  }
}

function kindOf(err: unknown): ErrorKind {
  if (
    err instanceof SdkErrors.APIConnectionTimeoutError ||
    err instanceof SdkErrors.APIUserAbortError
  ) {
    return 'timeout';
  }
  if (err instanceof SdkErrors.RateLimitError) return 'rate_limited';
  if (err instanceof SdkErrors.InternalServerError) return 'server';
  if (err instanceof SdkErrors.AuthenticationError) return 'auth';
  if (err instanceof SdkErrors.APIConnectionError) return 'connection';
  return 'other';
}

function replayError(kind: ErrorKind): Error {
  return kind === 'timeout'
    ? new SdkErrors.APIConnectionTimeoutError()
    : new SdkErrors.APIConnectionError({ message: `recorded ${kind} error` });
}

export function caseClient(opts: {
  mode: 'live' | 'replay';
  /** The real client, live only. */
  live?: ClaudeClient;
  store: Recordings;
  /** `<suite>/<case>`. */
  prefix: string;
  /** Where each call is logged (only `push` is used). */
  log: Pick<CallLog[], 'push'>;
  /** Names the agent from the request (system prompt and effort), for latency and cost. */
  agentOf: (body: Parameters<ClaudeClient['beta']['messages']['create']>[0]) => string;
}): ClaudeClient {
  let n = 0;
  return {
    beta: {
      messages: {
        async create(body, options) {
          const key = `${opts.prefix}#${n++}`;
          const agent = opts.agentOf(body);
          if (opts.mode === 'replay') {
            const rec = opts.store[key];
            if (!rec) {
              opts.log.push({ key, agent, ms: 0, ok: false, missing: true });
              throw new MissingRecording(key);
            }
            if ('error' in rec) {
              opts.log.push({ key, agent, ms: rec.ms, ok: false, error: rec.error });
              throw replayError(rec.error);
            }
            opts.log.push({
              key,
              agent,
              ms: rec.ms,
              ok: true,
              usage: rec.response.usage,
              servedBy: rec.response.model,
            });
            return rec.response;
          }
          const started = performance.now();
          try {
            const response = await opts.live!.beta.messages.create(body, options);
            const ms = Math.round(performance.now() - started);
            opts.store[key] = { response, ms };
            opts.log.push({
              key,
              agent,
              ms,
              ok: true,
              usage: response.usage,
              servedBy: response.model,
            });
            return response;
          } catch (err) {
            const ms = Math.round(performance.now() - started);
            const error = kindOf(err);
            opts.store[key] = { error, ms };
            opts.log.push({ key, agent, ms, ok: false, error });
            throw err;
          }
        },
      },
    },
  };
}
