import { pgTable, serial, integer, smallint, numeric, boolean, index } from "drizzle-orm/pg-core";
import { importsTable } from "./imports";
import { sourceCategoriesTable } from "./sourceCategories";

export const cashflowEntriesTable = pgTable(
  "cashflow_entries",
  {
    id: serial("id").primaryKey(),
    importId: integer("import_id")
      .notNull()
      .references(() => importsTable.id, { onDelete: "cascade" }),
    sourceCategoryId: integer("source_category_id")
      .notNull()
      .references(() => sourceCategoriesTable.id, { onDelete: "restrict" }),
    year: smallint("year").notNull(),
    month: smallint("month").notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    isCurrent: boolean("is_current").notNull().default(true),
  },
  (table) => [
    index("cashflow_entries_period_category_idx").on(
      table.year,
      table.month,
      table.sourceCategoryId,
      table.isCurrent,
    ),
  ],
);

export type CashflowEntry = typeof cashflowEntriesTable.$inferSelect;
