import { load } from '@std/dotenv';
import { configurationFromEnvironment } from './runtime/config.ts';
import { createDependencies } from './runtime/dependencies.ts';
import { pollWorker } from './runtime/poll-worker.ts';
import { logger } from './platform/logger.ts';

export function localCredentials(status: string) {
  let api, secret;
  try {
    const data = JSON.parse(status);
    api = data.API_URL;
    secret = data.SECRET_KEY;
  } catch {
    // Never include CLI output or parse context in the error.
    throw new Error('Unable to read local Supabase status.');
  }
  if (
    typeof api !== 'string' || !/^http:\/\/127\.0\.0\.1:\d+$/.test(api) ||
    typeof secret !== 'string' || !secret.startsWith('sb_secret_')
  ) throw new Error('Expected local Supabase on 127.0.0.1 with a secret key.');
  return { api, secret };
}

if (import.meta.main) {
  const root = new URL('../', import.meta.url);
  const status = await new Deno.Command('rtk', {
    args: ['supabase', 'status', '-o', 'json'],
    cwd: root,
    stdout: 'piped',
    stderr: 'null',
  }).output();
  if (!status.success) throw new Error('Start the local Supabase stack first.');
  const { api, secret } = localCredentials(
    new TextDecoder().decode(status.stdout),
  );
  // Never load backend/.env or inherit a remote database / mail configuration.
  await load({ envPath: new URL('.env.local', root), export: true });
  Deno.env.set('SUPABASE_URL', api);
  Deno.env.set('SUPABASE_SECRET_KEY', secret);
  Deno.env.set('WORKER_SCHEDULE_ENABLED', 'false');
  Deno.env.delete('RESEND_API_KEY');
  const config = configurationFromEnvironment(false);
  logger.info('worker.local', {
    database: api,
    scheduled: false,
    flights: !!config.flights,
  });
  await pollWorker(createDependencies(config));
}
