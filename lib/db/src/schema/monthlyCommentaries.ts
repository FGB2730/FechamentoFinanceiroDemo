import {
  pgTable,
  smallint,
  text,
  varchar,
  jsonb,
  integer,
  timestamp,
  primaryKey,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const commentaryStatusEnum = ["draft", "edited", "published"] as const;
export type CommentaryStatus = (typeof commentaryStatusEnum)[number];

export const commentaryGeneratorEnum = ["rule_based", "llm"] as const;
export type CommentaryGenerator = (typeof commentaryGeneratorEnum)[number];

export const monthlyCommentariesTable = pgTable(
  "monthly_commentaries",
  {
    year: smallint("year").notNull(),
    month: smallint("month").notNull(),
    generatedCommentary: text("generated_commentary"),
    editedCommentary: text("edited_commentary"),
    publishedCommentary: text("published_commentary"),
    status: varchar("status", { length: 16 })
      .notNull()
      .default("draft")
      .$type<CommentaryStatus>(),
    generator: varchar("generator", { length: 16 })
      .notNull()
      .default("rule_based")
      .$type<CommentaryGenerator>(),
    generatorMeta: jsonb("generator_meta"),
    editedBy: integer("edited_by").references(() => usersTable.id, { onDelete: "set null" }),
    publishedBy: integer("published_by").references(() => usersTable.id, { onDelete: "set null" }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [primaryKey({ columns: [table.year, table.month] })],
);

export type MonthlyCommentary = typeof monthlyCommentariesTable.$inferSelect;
