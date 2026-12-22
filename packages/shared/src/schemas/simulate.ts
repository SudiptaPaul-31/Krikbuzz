// POST /api/matches/:id/simulate (API.md §4.9, FEATURES F14): admin controls for the simulator.
import { z } from 'zod';
import { SIMULATOR } from '../constants.js';

const plain = (action: 'start' | 'pause' | 'resume' | 'step' | 'reset') =>
  z.object({ action: z.literal(action) }).strict();

export const FORCE_RUNS = [0, 1, 2, 3, 4, 6] as const;

const Force = z
  .object({
    action: z.literal('force'),
    wicket: z.literal(true).optional(),
    runs: z
      .number()
      .int()
      .refine((n) => (FORCE_RUNS as readonly number[]).includes(n), 'Must be 0, 1, 2, 3, 4 or 6.')
      .optional(),
  })
  .strict()
  .refine((f) => (f.wicket === undefined) !== (f.runs === undefined), {
    message: 'Give exactly one of wicket or runs.',
    path: ['wicket'],
  });

export const SimulateBody = z.discriminatedUnion('action', [
  plain('start'),
  plain('pause'),
  plain('resume'),
  plain('step'),
  plain('reset'),
  z
    .object({
      action: z.literal('speed'),
      intervalMs: z
        .number()
        .int()
        .min(SIMULATOR.MIN_BALL_INTERVAL_MS)
        .max(SIMULATOR.MAX_BALL_INTERVAL_MS),
    })
    .strict(),
  Force,
]);
export type SimulateBody = z.infer<typeof SimulateBody>;
export type SimulateAction = SimulateBody['action'];

export const SimulatorStatus = z.enum(['running', 'paused', 'stopped']);
export type SimulatorStatus = z.infer<typeof SimulatorStatus>;

export interface SimulatorView {
  status: SimulatorStatus;
  intervalMs: number;
  /** ISO time a pause ends on its own, or null. */
  autoResumeAt: string | null;
  lastSeq: number;
  /** Instance id of the leader that applied the command. */
  leader: string;
}
