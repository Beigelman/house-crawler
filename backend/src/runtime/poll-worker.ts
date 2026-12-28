import type { WorkerDependencies } from './ports.ts';
import { executeRun } from './execute-run.ts';
import { logger } from '../platform/logger.ts';
import { MissingFlightSchema } from '../flight/dependencies.ts';

export async function pollWorker(
  deps: WorkerDependencies & {
    shouldStop?: () => boolean;
  },
) {
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  while (!deps.shouldStop?.()) {
    try {
      await deps.store.heartbeat();
      const together = await deps.scheduleTogether?.().catch((e: unknown) => {
        logger.error('schedule.failed', e);
        return null;
      });
      try {
        const scheduled = together ?? await deps.schedule?.();
        if (scheduled?.outcome === 'accepted') {
          logger.info('schedule.accepted', {
            scheduled_at: scheduled.scheduled_at,
          });
        }
      } catch (e) {
        // An unavailable scheduler must not prevent manual queue processing.
        logger.error('schedule.failed', e);
      }
      let flights = deps.flights;
      try {
        if (!together) await deps.flights?.poll();
      } catch (e) {
        // Keep the property queue usable during a staged database rollout.
        if (e instanceof MissingFlightSchema) flights = undefined;
        logger.error('flight.schedule_failed', e);
      }
      const r = await executeRun('worker', { ...deps, flights });
      if (r.state !== 'idle') logger.info('worker.result', { ...r });
    } catch (e) {
      logger.error('worker.failed', e);
    }
    if (!deps.shouldStop?.()) await sleep(30000);
  }
}
