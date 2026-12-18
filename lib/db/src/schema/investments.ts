import {
  pgTable,
  serial,
  text,
  varchar,
  smallint,
  integer,
  numeric,
  date,
  boolean,
  timestamp,
  primaryKey,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const investmentBanksTable = pgTable("investment_banks", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  displayOrder: smallint("display_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
});

export type InvestmentBank = typeof investmentBanksTable.$inferSelect;

export const investmentProductKindEnum = [
  "fundo",
  "cdb",
  "rdb",
  "poupanca",
  "outros",
] as const;
export type InvestmentProductKind = (typeof investmentProductKindEnum)[number];

export const investmentProductsTable = pgTable("investment_products", {
  id: serial("id").primaryKey(),
  bankId: integer("bank_id")
    .notNull()
    .references(() => investmentBanksTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: varchar("kind", { length: 16 }).notNull().$type<InvestmentProductKind>(),
  noteNumber: text("note_number"),
  startDate: date("start_date"),
  dueDate: date("due_date"),
  principalAmount: numeric("principal_amount", { precision: 14, scale: 2 }),
  activeFromYear: smallint("active_from_year").notNull(),
  activeFromMonth: smallint("active_from_month").notNull(),
  activeToYear: smallint("active_to_year"),
  activeToMonth: smallint("active_to_month"),
  notes: text("notes"),
});

export type InvestmentProduct = typeof investmentProductsTable.$inferSelect;

export const investmentPositionsTable = pgTable(
  "investment_positions",
  {
    investmentProductId: integer("investment_product_id")
      .notNull()
      .references(() => investmentProductsTable.id, { onDelete: "cascade" }),
    year: smallint("year").notNull(),
    month: smallint("month").notNull(),
    grossValue: numeric("gross_value", { precision: 14, scale: 2 }).notNull(),
    irProvision: numeric("ir_provision", { precision: 14, scale: 2 }).notNull().default("0"),
    netValue: numeric("net_value", { precision: 14, scale: 2 }).notNull(),
    monthYield: numeric("month_yield", { precision: 14, scale: 2 }).notNull().default("0"),
    enteredBy: integer("entered_by").references(() => usersTable.id, { onDelete: "set null" }),
    enteredAt: timestamp("entered_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.investmentProductId, table.year, table.month] })],
);

export type InvestmentPosition = typeof investmentPositionsTable.$inferSelect;

export const investmentEventKindEnum = ["aporte", "resgate"] as const;
export type InvestmentEventKind = (typeof investmentEventKindEnum)[number];

/**
 * Dated deposit/withdrawal events per product (competência ano/mês). These are
 * investment annotations only — they NEVER create a cash entry (the cash leg
 * already comes from the Conta Azul CSV, categories MOV_INV*). The effective
 * principal of a product at a given month is Σ aportes − Σ resgates for events
 * dated on or before that month.
 */
export const investmentEventsTable = pgTable("investment_events", {
  id: serial("id").primaryKey(),
  investmentProductId: integer("investment_product_id")
    .notNull()
    .references(() => investmentProductsTable.id, { onDelete: "cascade" }),
  year: smallint("year").notNull(),
  month: smallint("month").notNull(),
  kind: varchar("kind", { length: 16 }).notNull().$type<InvestmentEventKind>(),
  // Positive magnitude; sign is implied by `kind` (aporte + / resgate −).
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  notes: text("notes"),
  enteredBy: integer("entered_by").references(() => usersTable.id, { onDelete: "set null" }),
  enteredAt: timestamp("entered_at", { withTimezone: true }).notNull().defaultNow(),
});

export type InvestmentEvent = typeof investmentEventsTable.$inferSelect;
