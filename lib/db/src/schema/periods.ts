import { pgTable, smallint, varchar, integer, timestamp, text, primaryKey } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const periodStateEnum = ["draft", "validated", "published", "reopened"] as const;
export type PeriodState = (typeof periodStateEnum)[number];

export const periodsTable = pgTable(
  "periods",
  {
    year: smallint("year").notNull(),
    month: smallint("month").notNull(),
    state: varchar("state", { length: 16 }).notNull().default("draft").$type<PeriodState>(),
    validatedBy: integer("validated_by").references(() => usersTable.id, { onDelete: "set null" }),
    validatedAt: timestamp("validated_at", { withTimezone: true }),
    publishedBy: integer("published_by").references(() => usersTable.id, { onDelete: "set null" }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    notes: text("notes"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [primaryKey({ columns: [table.year, table.month] })],
);

export type Period = typeof periodsTable.$inferSelect;

export const periodEventsTable = pgTable("period_events", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  year: smallint("year").notNull(),
  month: smallint("month").notNull(),
  fromState: varchar("from_state", { length: 16 }).$type<PeriodState | null>(),
  toState: varchar("to_state", { length: 16 }).notNull().$type<PeriodState>(),
  byUser: integer("by_user").references(() => usersTable.id, { onDelete: "set null" }),
  reason: text("reason"),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

export type PeriodEvent = typeof periodEventsTable.$inferSelect;
