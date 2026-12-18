import { pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const sourceCategoriesTable = pgTable(
  "source_categories",
  {
    id: serial("id").primaryKey(),
    rawName: text("raw_name").notNull(),
    rawGroup: text("raw_group"),
    rawSubgroup: text("raw_subgroup"),
    rawPath: text("raw_path").notNull(),
    normalizedName: text("normalized_name").notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("source_categories_path_normalized_idx").on(table.rawPath, table.normalizedName),
  ],
);

export type SourceCategory = typeof sourceCategoriesTable.$inferSelect;
