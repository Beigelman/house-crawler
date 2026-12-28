import type { WorkerDependencies } from './ports.ts';
import { workerStore } from './supabase-worker-store.ts';
import { sendNewPropertiesEmail } from '../property/notifications/send-property-email.ts';
import { createProvider } from '../property/providers/registry.ts';
import { flightDependencies } from '../flight/dependencies.ts';
import type { loadConfiguration } from './config.ts';

export function createDependencies(
  config: Awaited<ReturnType<typeof loadConfiguration>>,
): WorkerDependencies {
  const store = workerStore();
  return {
    store,
    flights: config.flights ? flightDependencies(config.flights) : undefined,
    validationMaxUnknownPercent: config.validationMaxUnknownPercent,
    schedule: config.scheduleEnabled ? store.schedule : undefined,
    scheduleTogether: config.scheduleEnabled && config.flights?.scheduled
      ? store.scheduleTogether
      : undefined,
    sendEmail: sendNewPropertiesEmail,
    providers: createProvider,
  };
}
