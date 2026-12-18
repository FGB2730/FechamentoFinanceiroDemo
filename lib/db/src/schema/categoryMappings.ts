import { pgTable, serial, integer, smallint, text, timestamp, varchar, index } from "drizzle-orm/pg-core";
import { sourceCategoriesTable } from "./sourceCategories";
import { managerialCategoriesTable } from "./managerialCategories";
import { usersTable } from "./users";
import { peopleEntitiesTable } from "./peopleEntities";

export const compensationTypeEnum = [
  "salary",
  "benefit_food_transport",
  "health_plan",
  "dental_plan",
  "commission",
  "payroll_charges",
  "pro_labore",
  "profit_distribution",
  "pension_or_payroll_deduction",
  "other_people_expense",
  "not_applicable",
] as const;

export type CompensationType = (typeof compensationTypeEnum)[number];

export const categoryMappingsTable = pgTable(
  "category_mappings",
  {
    id: serial("id").primaryKey(),
    sourceCategoryId: integer("source_category_id")
      .notNull()
      // RESTRICT: a source category with any mapping (any validity) must never
      // be removed implicitly; cancel cleanup only deletes unmapped sources.
      .references(() => sourceCategoriesTable.id, { onDelete: "restrict" }),
    managerialCategoryId: integer("managerial_category_id")
      .notNull()
      .references(() => managerialCategoriesTable.id, { onDelete: "restrict" }),
    validFromYear: smallint("valid_from_year").notNull(),
    validFromMonth: smallint("valid_from_month").notNull(),
    validToYear: smallint("valid_to_year"),
    validToMonth: smallint("valid_to_month"),
    mappedBy: integer("mapped_by").references(() => usersTable.id, { onDelete: "set null" }),
    mappedAt: timestamp("mapped_at", { withTimezone: true }).notNull().defaultNow(),
    notes: text("notes"),
    personId: integer("person_id").references(() => peopleEntitiesTable.id, {
      onDelete: "set null",
    }),
    compensationType: varchar("compensation_type", { length: 64 }).$type<CompensationType>(),
  },
  (table) => [
    index("category_mappings_source_idx").on(
      table.sourceCategoryId,
      table.validFromYear,
      table.validFromMonth,
    ),
  ],
);

export type CategoryMapping = typeof categoryMappingsTable.$inferSelect;
