import { logger, withLogContext } from '../../platform/logger.ts';
import type { EmailState, PropertyDependencies } from '../ports.ts';
import type { ScrapedListing } from '../../../../shared/property.ts';

export async function notifyNewProperties(
  notifications: ReadonlyMap<string, ScrapedListing[]>,
  deps: {
    sendEmail: PropertyDependencies['sendEmail'];
    renewLease: () => Promise<unknown>;
  },
  signal: AbortSignal,
): Promise<EmailState> {
  let failed = false;
  for (const [recipient, items] of notifications) {
    signal.throwIfAborted();
    await deps.renewLease();
    signal.throwIfAborted();
    await withLogContext({
      stage: 'notification',
      listing_urls: items.map((p) => p.url),
    }, async () => {
      try {
        const result = await deps.sendEmail(items, recipient);
        if (result.success) {
          logger.info('notification.sent', { count: items.length });
        } else {
          failed = true;
          logger.error('notification.failed', result.error);
        }
      } catch (e) {
        logger.error('notification.failed', e);
        failed = true;
      }
    });
  }
  return failed ? 'failed' : notifications.size ? 'sent' : 'not_needed';
}
