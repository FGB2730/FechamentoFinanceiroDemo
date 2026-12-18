import {
  integer,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  timestamp,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const monthlyBillingsTable = pgTable(
  "monthly_billings",
  {
    year: smallint("year").notNull(),
    month: smallint("month").notNull(),
    servicos: numeric("servicos", { precision: 15, scale: 2 }).notNull(),
    produtos: numeric("produtos", { precision: 15, scale: 2 }).notNull(),
    updatedBy: integer("updated_by").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [primaryKey({ columns: [table.year, table.month] })],
);

export type MonthlyBilling = typeof monthlyBillingsTable.$inferSelect;