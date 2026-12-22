// What the admin route needs from the simulator. Modules may not import sim/ (layering), so the
// route depends on this interface and sim/control.ts implements it.
import type { SimulateBody, SimulatorView } from '@krikbuzz/shared';

export interface SimulatorPort {
  /** Applies the command on the leader (directly, or forwarded over Redis) and returns its view. */
  apply(command: SimulateBody): Promise<SimulatorView>;
}

/** No leader acknowledged the command in time (e.g. mid-failover). Maps to 503. */
export class SimulatorUnavailableError extends Error {
  constructor(message = 'The simulator leader did not respond. Try again in a few seconds.') {
    super(message);
    this.name = 'SimulatorUnavailableError';
  }
}
