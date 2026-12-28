import { logger, withLogContext } from '../../platform/logger.ts';
import { sendResendEmail } from '../../platform/resend-email.ts';
import type { EmailState } from '../../property/ports.ts';
import type { FlightDependencies, FlightJob, PriceChange } from '../ports.ts';
import {
  priceDecreaseEmail,
  priceIncreaseEmail,
} from './flight-price-email.ts';

export async function notifyFlightPriceChanges(
  job: FlightJob,
  flights: FlightDependencies,
  renewLease: () => Promise<unknown>,
  signal: AbortSignal,
): Promise<EmailState> {
  const searches = job.searches.filter((search) =>
    search.notification_emails?.length
  );
  if (!searches.length) return 'not_needed';
  signal.throwIfAborted();

  let changes: PriceChange[];
  try {
    changes = await flights.priceChanges(job);
  } catch (error) {
    logger.error('flight_notification.lookup_failed', error);
    return 'failed';
  }

  let state: EmailState = 'not_needed';
  for (const search of searches) {
    const fares = changes.filter((change) => change.search_id === search.id);
    for (
      const [template, items] of [
        [
          priceIncreaseEmail,
          fares.filter((f) => f.price_cents > f.previous_price_cents),
        ],
        [
          priceDecreaseEmail,
          fares.filter((f) => f.price_cents < f.previous_price_cents),
        ],
      ] as const
    ) {
      if (!items.length) continue;
      const apiKey = Deno.env.get('RESEND_API_KEY');
      if (!apiKey) {
        logger.error(
          'flight_notification.failed',
          'RESEND_API_KEY não está configurada',
        );
        return 'failed';
      }
      for (const recipient of new Set(search.notification_emails)) {
        signal.throwIfAborted();
        await renewLease();
        signal.throwIfAborted();
        const result = await withLogContext(
          { stage: 'notification', search_id: search.id },
          () =>
            sendResendEmail(
              apiKey,
              recipient,
              () => template(search.name, items),
            ),
        );
        if (!result.success) state = 'failed';
        else if (state === 'not_needed') state = 'sent';
      }
    }
  }
  return state;
}
