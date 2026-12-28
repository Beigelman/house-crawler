import { load } from '@std/dotenv';

export async function loadConfiguration(validate = true) {
  await load({ export: true });
  return configurationFromEnvironment(validate);
}

export function configurationFromEnvironment(validate = true) {
  const threshold = validate
    ? Deno.env.get('VALIDATOR_MAX_UNKNOWN_PERCENT')
    : undefined;
  const validationMaxUnknownPercent = threshold === undefined
    ? undefined
    : Number(threshold);
  if (
    validationMaxUnknownPercent !== undefined &&
    (!threshold?.trim() || !Number.isFinite(validationMaxUnknownPercent) ||
      validationMaxUnknownPercent < 0 || validationMaxUnknownPercent >= 100)
  ) {
    throw new Error(
      'VALIDATOR_MAX_UNKNOWN_PERCENT must be a number from 0 to less than 100',
    );
  }
  const scheduleEnabled = Deno.env.get('WORKER_SCHEDULE_ENABLED') !== 'false';
  const apiKey = Deno.env.get('SERPAPI_KEY')?.trim();
  const monthlyLimit = Number(Deno.env.get('FLIGHT_MONTHLY_LIMIT') ?? 250);
  const runLimit = Number(Deno.env.get('FLIGHT_RUN_LIMIT') ?? 20);
  const enabled = (Deno.env.get('FLIGHT_ENABLED') ?? 'true') === 'true';
  // Invalid flight settings must never take down property collection.
  const flights = enabled && apiKey &&
      [monthlyLimit, runLimit].every((n) =>
        Number.isInteger(n) && n > 0 && n <= 2147483647
      )
    ? {
      apiKey,
      monthlyLimit,
      runLimit,
      scheduled: scheduleEnabled &&
        (Deno.env.get('FLIGHT_SCHEDULE_ENABLED') ?? 'true') === 'true',
    }
    : undefined;
  return {
    scheduleEnabled,
    flights,
    validationMaxUnknownPercent,
  };
}
