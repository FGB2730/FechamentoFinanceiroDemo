import { pool } from "@workspace/db";
import { backfillOpeningEvents } from "../lib/investmentBackfill";

async function main(): Promise<void> {
  const created = await backfillOpeningEvents();
  // eslint-disable-next-line no-console
  console.log(`[backfill] opening investment events created: ${created}`);
  await pool.end();
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("[backfill] failed", err);
  process.exit(1);
});
