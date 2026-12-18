import {
  pgTable,
  smallint,
  numeric,
  varchar,
  timestamp,
  primaryKey,
} from "drizzle-orm/pg-core";

export const reconciliationStatusEnum = ["ok", "warn", "fail"] as const;
export type ReconciliationStatus = (typeof reconciliationStatusEnum)[number];

export const reconciliationsTable = pgTable(
  "reconciliations",
  {
    year: smallint("year").notNull(),
    month: smallint("month").notNull(),
    cashflowClosingBalance: numeric("cashflow_closing_balance", {
      precision: 14,
      scale: 2,
    }).notNull(),
    manualTotalBalance: numeric("manual_total_balance", { precision: 14, scale: 2 }).notNull(),
    difference: numeric("difference", { precision: 14, scale: 2 }).notNull(),
    status: varchar("status", { length: 8 }).notNull().$type<ReconciliationStatus>(),
    tolerance: numeric("tolerance", { precision: 14, scale: 2 }).notNull().default("0.01"),
    warnThreshold: numeric("warn_threshold", { precision: 14, scale: 2 }).notNull().default("100.00"),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.year, table.month] })],
);

export type Reconciliation = typeof reconciliationsTable.$inferSelect;
