/**
 * Resets all application data and re-seeds the 13-month public demo dataset.
 * Refuses to run in production/deployment environments.
 */

import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { logger } from "../lib/logger";
import { runSeedDemo } from "./seedDemo";

async function main() {
  if (
    process.env.NODE_ENV === "production" ||
    process.env.REPLIT_DEPLOYMENT ||
    process.env.REPLIT_DEPLOYMENT_ID
  ) {
    throw new Error("demo:reset refused: production/deployment environment detected.");
  }

  logger.info("demo:reset — truncating demo tables");
  await db.execute(sql`
    TRUNCATE TABLE
      audit_log,
      period_events,
      periods,
      reconciliations,
      monthly_commentaries,
      monthly_billings,
      cashflow_entries,
      receivable_entries,
      manual_receivable_adjustments,
      imports,
      category_mappings,
      source_categories,
      cash_balances,
      cash_accounts,
      investment_positions,
      investment_events,
      investment_products,
      investment_banks,
      people_entities,
      managerial_categories,
      session,
      users
    RESTART IDENTITY CASCADE
  `);

  await runSeedDemo();
  logger.info("demo:reset — completed successfully");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    logger.error({ err }, "demo:reset failed");
    process.exit(1);
  });
