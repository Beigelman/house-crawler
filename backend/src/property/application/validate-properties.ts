import { logger, withLogContext } from '../../platform/logger.ts';
import type {
  CrawlJob,
  PropertyDependencies,
  ValidationResult,
  ValidationSummary,
} from '../ports.ts';
import { providerIdForUrl } from '../provider-id.ts';

export const DEFAULT_MAX_UNKNOWN_PERCENT = 10;
const MIN_PROVIDER_UNKNOWNS = 5;

const defaultParams = {
  neighborhoods: [],
  numberOfRooms: [],
  numberOfSuites: 0,
  minArea: 0,
  maxArea: 0,
  minPrice: 0,
  maxPrice: 0,
  hasElevator: false,
  hasParking: false,
};

export async function validateProperties(
  run: CrawlJob,
  deps: PropertyDependencies,
  signal: AbortSignal,
): Promise<ValidationSummary> {
  const maxUnknownPercent = deps.validationMaxUnknownPercent ??
    DEFAULT_MAX_UNKNOWN_PERCENT;
  const counts = {
    active: 0,
    removed: 0,
    unknown: 0,
    successes: 0,
    failures: 0,
    total: 0,
  };
  const byProvider = new Map<string, { unknown: number; total: number }>();
  const params = run.searches[0]?.params ?? defaultParams;

  try {
    const listings = await deps.store.listings();
    counts.total = listings.length;
    for (const listing of listings) {
      signal.throwIfAborted();
      const id = providerIdForUrl(listing.url);
      const provider = id ?? listing.source ?? 'unsupported';
      await withLogContext(
        { listing_url: listing.url, provider, stage: 'validation' },
        async () => {
          try {
            logger.info('listing.validation_started');
            const result: ValidationResult = id
              ? await deps.providers(id, params, signal).verify(listing.url)
              : {
                last_check_result: 'unknown',
                reason: 'unsupported_provider',
                attempts: 0,
              };
            signal.throwIfAborted();
            const outcome = result.last_check_result;
            if (outcome === 'unknown') {
              logger.warn(
                'listing.validation_inconclusive',
                result.error,
                result,
              );
            }

            await deps.store.recordValidation(run, listing.url, result);
            counts[outcome]++;
            if (outcome !== 'unknown') counts.successes++;
            const group = byProvider.get(provider) ?? { unknown: 0, total: 0 };
            group.total++;
            if (outcome === 'unknown') group.unknown++;
            byProvider.set(provider, group);
            logger.info('listing.validation_completed', {
              last_check_result: outcome,
              http_status: result.http_status,
              attempts: result.attempts,
            });
            await (deps.sleep ??
              ((ms: number) => new Promise((r) => setTimeout(r, ms))))(1500);
          } catch (error) {
            logger.error('listing.validation_failed', error);
            throw error;
          }
        },
      );
    }
    signal.throwIfAborted();
  } catch (error) {
    logger.error('run.validation_aborted', error, { ...counts, failures: 1 });
    throw error;
  }

  const exceedsThreshold = ({ unknown, total }: {
    unknown: number;
    total: number;
  }) => unknown * 100 > total * maxUnknownPercent;
  const degradedProviders = [...byProvider].filter(([, group]) =>
    group.unknown >= MIN_PROVIDER_UNKNOWNS && exceedsThreshold(group)
  ).map(([provider]) => provider);

  const degraded = counts.unknown > 0 &&
    (counts.successes === 0 || exceedsThreshold(counts) ||
      degradedProviders.length > 0);
  return {
    ...counts,
    health: degraded
      ? 'degraded'
      : counts.unknown
      ? 'completed_with_warnings'
      : 'healthy',
    max_unknown_percent: maxUnknownPercent,
    degraded_providers: degradedProviders,
  };
}
