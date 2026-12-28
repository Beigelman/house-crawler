import type { CommandKind } from '../../src/runtime/ports.ts';
// Local-only process used to exercise the shared production run boundary.
import { admin, sql } from './local.ts';
import { workerStore } from '../../src/runtime/supabase-worker-store.ts';
import { executeRun } from '../../src/runtime/execute-run.ts';
let contacted = false;
const observed = async () => {
  if (!contacted) {
    console.log('PROVIDER_CONTACT');
    contacted = true;
  }
  await new Promise((r) => setTimeout(r, 1500));
};
const result = await executeRun(Deno.args[0] as CommandKind, {
  store: workerStore(admin),
  providers: () => ({
    collect: async () => {
      await observed();
      return { properties: [], outcome: 'succeeded', error: null };
    },
    verify: async () => {
      await observed();
      return { last_check_result: 'active' };
    },
  }),
  sendEmail: () => Promise.resolve({ success: true }),
});
console.log(result.state);
await sql.end();
