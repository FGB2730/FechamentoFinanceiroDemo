import {
  pgTable,
  serial,
  integer,
  text,
  date,
  numeric,
  boolean,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const manualReceivableAdjustmentsTable = pgTable(
  "manual_receivable_adjustments",
  {
    id: serial("id").primaryKey(),
    clientName: text("client_name").notNull(),
    description: text("description").notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    dueDate: date("due_date").notNull(),
    reason: text("reason").notNull(),
    active: boolean("active").notNull().default(true),
    createdBy: integer("created_by").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("manual_receivable_adjustments_active_idx").on(table.active),
    index("manual_receivable_adjustments_due_idx").on(table.dueDate),
  ],
);

export type ManualReceivableAdjustment =
  typeof manualReceivableAdjustmentsTable.$inferSelect;
