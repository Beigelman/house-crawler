import type { CommandKind, JobResult, WorkerDependencies } from './ports.ts';
import { sanitizeDiagnostic } from '../platform/diagnostics.ts';
import { logger, withLogContext } from '../platform/logger.ts';
import { collectProperties } from '../property/application/collect-properties.ts';
import { validateProperties } from '../property/application/validate-properties.ts';
import { notifyNewProperties } from '../property/application/notify-new-properties.ts';
import type { EmailState } from '../property/ports.ts';
import { collectFlights } from '../flight/collect.ts';
import { notifyFlightPriceChanges } from '../flight/notifications/notify-price-changes.ts';

export async function executeRun(
  kind: CommandKind,
  deps: WorkerDependencies,
): Promise<JobResult> {
  return await withLogContext({ command: kind }, async () => {
    let run;
    try {
      run = await deps.store.claim(kind, !!deps.flights);
    } catch (e) {
      logger.error('run.claim_failed', e);
      throw e;
    }
    if (!run) {
      const activeId = kind === 'worker'
        ? null
        : await deps.store.activeJobId?.() ?? null;
      return {
        job_id: activeId,
        state: kind === 'worker' ? 'idle' : 'busy',
        summary: kind === 'worker'
          ? 'Coletor ocioso'
          : `Execução ${activeId ?? 'não iniciada'}: busy`,
      };
    }
    return await withLogContext(
      { job_id: run.job_id, job_kind: run.kind },
      async () => {
        const started = performance.now();
        logger.info('run.started', {
          search_ids: run.searches.map((search) => search.id),
        });
        const controller = new AbortController();
        let renewal: Promise<unknown> = Promise.resolve();
        const timer = setInterval(() => {
          renewal = renewal.then(async () => {
            await deps.store.renew(run);
            await deps.store.heartbeat();
          }).catch((e) => {
            logger.error('run.lease_renewal_failed', e);
            controller.abort(e);
          });
        }, 30000);
        let email: EmailState = 'not_needed';
        try {
          const result = run.kind === 'flight_collect'
            ? await collectFlights(run, deps.flights, controller.signal)
            : run.kind === 'validate'
            ? await validateProperties(run, deps, controller.signal)
            : await collectProperties(run, deps, controller.signal);
          const validation = 'health' in result ? result : null;
          const { successes, failures } = result;
          if (run.kind === 'flight_collect' && deps.flights && successes) {
            email = await notifyFlightPriceChanges(
              run,
              deps.flights,
              () => deps.store.renew(run),
              controller.signal,
            );
          } else if ('notifications' in result && result.notifications) {
            email = await notifyNewProperties(
              result.notifications,
              {
                sendEmail: deps.sendEmail,
                renewLease: () => deps.store.renew(run),
              },
              controller.signal,
            );
          }
          clearInterval(timer);
          await renewal;
          controller.signal.throwIfAborted();
          const degraded = validation?.health === 'degraded';
          const state = failures || degraded
            ? (successes ? 'partial' : 'failed')
            : 'succeeded';
          await deps.store.finish(
            run,
            state,
            email,
            degraded ? 'validation_degraded' : undefined,
          );
          logger.info('run.completed', {
            state,
            email,
            successes,
            failures,
            ...validation,
            duration_ms: Math.round(performance.now() - started),
          });
          return {
            job_id: run.job_id,
            state,
            summary: `Execução ${run.job_id}: ${state}`,
            ...(validation ? { validation } : {}),
          };
        } catch (e) {
          logger.error('run.failed', e, {
            email,
            duration_ms: Math.round(performance.now() - started),
          });
          if (!controller.signal.aborted) {
            try {
              await deps.store.finish(
                run,
                'failed',
                email,
                sanitizeDiagnostic(e),
              );
            } catch (finishError) {
              logger.error('run.finish_failed', finishError);
            }
          }
          throw e;
        } finally {
          clearInterval(timer);
          await renewal;
        }
      },
    );
  });
}
