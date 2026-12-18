import {
  pgTable,
  serial,
  text,
  varchar,
  smallint,
  boolean,
  integer,
  numeric,
  timestamp,
  primaryKey,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const cashAccountKindEnum = ["bank", "cash"] as const;
export type CashAccountKind = (typeof cashAccountKindEnum)[number];

export const cashAccountsTable = pgTable("cash_accounts", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  kind: varchar("kind", { length: 16 }).notNull().$type<CashAccountKind>(),
  displayOrder: smallint("display_order").notNull().default(0),
  includedInCashflowTotal: boolean("included_in_cashflow_total").notNull().default(true),
  activeFromYear: smallint("active_from_year").notNull(),
  activeFromMonth: smallint("active_from_month").notNull(),
  activeToYear: smallint("active_to_year"),
  activeToMonth: smallint("active_to_month"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type CashAccount = typeof cashAccountsTable.$inferSelect;

export const cashBalancesTable = pgTable(
  "cash_balances",
  {
    cashAccountId: integer("cash_account_id")
      .notNull()
      .references(() => cashAccountsTable.id, { onDelete: "cascade" }),
    year: smallint("year").notNull(),
    month: smallint("month").notNull(),
    balance: numeric("balance", { precision: 14, scale: 2 }).notNull(),
    enteredBy: integer("entered_by").references(() => usersTable.id, { onDelete: "set null" }),
    enteredAt: timestamp("entered_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.cashAccountId, table.year, table.month] })],
);

export type CashBalance = typeof cashBalancesTable.$inferSelect;
