import { pgTable, serial, text, integer, boolean, smallint, varchar, AnyPgColumn } from "drizzle-orm/pg-core";

export const managerialCategoryKindEnum = [
  "revenue",
  "revenue_financial",
  "expense",
  "profit_distribution",
  "capex",
  "investment_movement",
  "bank_transfer",
  "other",
] as const;

export type ManagerialCategoryKind = (typeof managerialCategoryKindEnum)[number];

export const managerialCategoriesTable = pgTable("managerial_categories", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  namePt: text("name_pt").notNull(),
  parentId: integer("parent_id").references((): AnyPgColumn => managerialCategoriesTable.id, {
    onDelete: "set null",
  }),
  kind: varchar("kind", { length: 32 }).notNull().$type<ManagerialCategoryKind>(),
  affectsOperatingResult: boolean("affects_operating_result").notNull().default(true),
  sortOrder: smallint("sort_order").notNull().default(0),
});

export type ManagerialCategory = typeof managerialCategoriesTable.$inferSelect;
