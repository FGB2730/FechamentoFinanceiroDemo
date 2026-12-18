import {
  pgTable,
  serial,
  text,
  integer,
  jsonb,
  timestamp,
  varchar,
  date,
  index,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const importKindEnum = ["cashflow_csv", "receivables_xlsx"] as const;
export type ImportKind = (typeof importKindEnum)[number];

export const importStatusEnum = ["pending_confirmation", "success", "failed", "cancelled"] as const;
export type ImportStatus = (typeof importStatusEnum)[number];

export const importsTable = pgTable(
  "imports",
  {
    id: serial("id").primaryKey(),
    kind: varchar("kind", { length: 32 }).notNull().$type<ImportKind>(),
    originalFilename: text("original_filename").notNull(),
    fileHash: text("file_hash").notNull(),
    bytes: integer("bytes").notNull(),
    rowCount: integer("row_count").notNull().default(0),
    importedBy: integer("imported_by").references(() => usersTable.id, { onDelete: "set null" }),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
    status: varchar("status", { length: 32 })
      .notNull()
      .default("pending_confirmation")
      .$type<ImportStatus>(),
    error: text("error"),
    coveredPeriods: jsonb("covered_periods")
      .notNull()
      .default([])
      .$type<{ year: number; month: number }[]>(),
    referenceDate: date("reference_date"),
    rawPayload: jsonb("raw_payload"),
  },
  (table) => [
    index("imports_hash_idx").on(table.fileHash),
    index("imports_kind_imported_at_idx").on(table.kind, table.importedAt),
  ],
);

export type ImportRecord = typeof importsTable.$inferSelect;
