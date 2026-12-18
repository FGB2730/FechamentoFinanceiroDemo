import { pgTable, serial, text, smallint, varchar, timestamp } from "drizzle-orm/pg-core";

export const personTypeEnum = ["employee", "partner", "other"] as const;
export type PersonType = (typeof personTypeEnum)[number];

export const peopleEntitiesTable = pgTable("people_entities", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  type: varchar("type", { length: 16 }).$type<PersonType>().notNull().default("employee"),
  activeFromYear: smallint("active_from_year").notNull(),
  activeFromMonth: smallint("active_from_month").notNull(),
  activeToYear: smallint("active_to_year"),
  activeToMonth: smallint("active_to_month"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type PersonEntity = typeof peopleEntitiesTable.$inferSelect;
