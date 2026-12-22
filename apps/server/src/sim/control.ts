// Admin commands reach the leader (ARCHITECTURE §8.3). On the leader they apply directly; any
// other instance publishes them on `sim:control:{match}` and waits for the leader's reply on its
// own reply channel. No reply within 2 s → SimulatorUnavailableError (503, safe to retry).
import { randomUUID } from 'node:crypto';
import { SimulateBody, type SimulatorView } from '@krikbuzz/shared';
import { SimulatorUnavailableError, type SimulatorPort } from '../modules/admin/port.js';
import type { Logger } from '../observability/logger.js';
import { waitForRedis, type Redis } from '../redis/client.js';
import { channels } from '../redis/keys.js';
import type { Simulator } from './simulator.js';

interface Request {
  id: string;
  replyTo: string;
  command: unknown;
}

type Reply =
  { id: string; ok: true; view: SimulatorView } | { id: string; ok: false; error: string };

export interface SimControlDeps {
  matchId: string;
  instanceId: string;
  logger: Logger;
  simulator: Simulator;
  /** For publishing commands and replies. */
  publisher?: Redis | undefined;
  /** A dedicated connection in subscriber mode (redis.duplicate()). */
  subscriber?: Redis | undefined;
  timeoutMs?: number;
}

export interface SimControl extends SimulatorPort {
  start(): Promise<void>;
  close(): Promise<void>;
}

export function createSimControl(deps: SimControlDeps): SimControl {
  const timeoutMs = deps.timeoutMs ?? 2_000;
  const controlChannel = channels.simControl(deps.matchId);
  const replyChannel = channels.simControlReply(deps.instanceId);
  const log = deps.logger.child({ component: 'sim-control' });
  const pending = new Map<string, (reply: Reply) => void>();

  async function onCommand(raw: string): Promise<void> {
    if (!deps.simulator.isLeading || !deps.publisher) return; // only the leader answers
    let request: Request;
    try {
      request = JSON.parse(raw) as Request;
    } catch {
      return;
    }
    const parsed = SimulateBody.safeParse(request.command);
    let reply: Reply;
    if (!parsed.success) {
      reply = { id: request.id, ok: false, error: 'invalid' };
    } else {
      try {
        reply = { id: request.id, ok: true, view: await deps.simulator.apply(parsed.data) };
      } catch (err) {
        if (err instanceof SimulatorUnavailableError) return; // let the caller time out and retry
        log.error({ err }, 'forwarded simulator command failed');
        reply = { id: request.id, ok: false, error: 'failed' };
      }
    }
    await deps.publisher.publish(request.replyTo, JSON.stringify(reply));
  }

  function onReply(raw: string): void {
    try {
      const reply = JSON.parse(raw) as Reply;
      pending.get(reply.id)?.(reply);
    } catch {
      // ignore malformed replies
    }
  }

  async function forward(command: SimulateBody): Promise<SimulatorView> {
    const { publisher } = deps;
    if (!publisher || !deps.subscriber) throw new SimulatorUnavailableError();
    const id = randomUUID();
    const reply = await new Promise<Reply | null>((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve(null);
      }, timeoutMs);
      pending.set(id, (r) => {
        clearTimeout(timer);
        pending.delete(id);
        resolve(r);
      });
      const request: Request = { id, replyTo: replyChannel, command };
      publisher.publish(controlChannel, JSON.stringify(request)).catch(() => {
        clearTimeout(timer);
        pending.delete(id);
        resolve(null);
      });
    });
    if (!reply) throw new SimulatorUnavailableError();
    if (!reply.ok) throw new Error(`Simulator command failed on the leader (${reply.error}).`);
    return reply.view;
  }

  return {
    async start() {
      const { subscriber } = deps;
      if (!subscriber) return;
      subscriber.on('message', (channel: string, message: string) => {
        if (channel === controlChannel) {
          void onCommand(message).catch((err: unknown) =>
            log.error({ err }, 'simulator command handling failed'),
          );
        } else if (channel === replyChannel) {
          onReply(message);
        }
      });
      // A duplicate()d connection starts disconnected and our clients don't queue commands, so
      // wait for it. If Redis is down at boot, subscribe when it comes up (ioredis re-subscribes
      // by itself after later reconnects).
      let subscribed = false;
      const subscribe = async () => {
        if (subscribed) return;
        await subscriber.subscribe(controlChannel, replyChannel);
        subscribed = true;
      };
      subscriber.once('ready', () => {
        void subscribe().catch((err: unknown) =>
          log.warn({ err }, 'could not subscribe to simulator control'),
        );
      });
      if (await waitForRedis(subscriber)) await subscribe();
    },

    async apply(command) {
      if (deps.simulator.isLeading) return deps.simulator.apply(command);
      return forward(command);
    },

    async close() {
      for (const resolve of pending.values()) resolve({ id: '', ok: false, error: 'closing' });
      pending.clear();
      await deps.subscriber?.quit().catch(() => undefined);
    },
  };
}
