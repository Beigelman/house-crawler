import { load } from '@std/dotenv';

export async function loadConfiguration(validate = true) {
  await load({ export: true });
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
  return {
    scheduleEnabled: Deno.env.get('WORKER_SCHEDULE_ENABLED') !== 'false',
    validationMaxUnknownPercent,
  };
}
