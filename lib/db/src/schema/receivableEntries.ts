import {
  pgTable,
  serial,
  integer,
  text,
  date,
  numeric,
  varchar,
  boolean,
  index,
} from "drizzle-orm/pg-core";
import { importsTable } from "./imports";

export const receivableStatusEnum = ["atrasado", "em_aberto", "pago"] as const;
export type ReceivableStatus = (typeof receivableStatusEnum)[number];

export const receivableEntriesTable = pgTable(
  "receivable_entries",
  {
    id: serial("id").primaryKey(),
    importId: integer("import_id")
      .notNull()
      .references(() => importsTable.id, { onDelete: "cascade" }),
    clientCnpj: text("client_cnpj"),
    clientName: text("client_name").notNull(),
    referenceCode: text("reference_code"),
    competenceDate: date("competence_date"),
    dueDate: date("due_date"),
    predictedDate: date("predicted_date"),
    description: text("description"),
    originalAmount: numeric("original_amount", { precision: 14, scale: 2 }).notNull(),
    openAmount: numeric("open_amount", { precision: 14, scale: 2 }).notNull(),
    paymentMethod: text("payment_method"),
    bankAccount: text("bank_account"),
    status: varchar("status", { length: 16 }).notNull().$type<ReceivableStatus>(),
    invoiceNumber: text("invoice_number"),
    category: text("category"),
    rawStatus: text("raw_status"),
    isCurrent: boolean("is_current").notNull().default(true),
  },
  (table) => [
    index("receivable_entries_due_idx").on(table.dueDate, table.isCurrent),
    index("receivable_entries_client_idx").on(table.clientName),
  ],
);

export type ReceivableEntry = typeof receivableEntriesTable.$inferSelect;
