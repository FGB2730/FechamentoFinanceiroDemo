import { Router, type IRouter } from "express";
import { asc, eq } from "drizzle-orm";
import { db, peopleEntitiesTable, categoryMappingsTable } from "@workspace/db";
import { z } from "zod";
import { requireAdmin, requireAuth } from "../middlewares/auth";
import { normalizeName } from "../lib/normalizeName";

const router: IRouter = Router();

// ---------------------------------------------------------------------------
// Validation schemas
// ---------------------------------------------------------------------------

const CreatePersonBody = z.object({
  name: z.string().min(1).max(120).trim(),
  type: z.enum(["employee", "partner", "other"]).default("employee"),
  activeFromYear: z.number().int().min(2000).max(2100),
  activeFromMonth: z.number().int().min(1).max(12),
  activeToYear: z.number().int().min(2000).max(2100).nullable().optional(),
  activeToMonth: z.number().int().min(1).max(12).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

const PatchPersonBody = z.object({
  name: z.string().min(1).max(120).trim().optional(),
  type: z.enum(["employee", "partner", "other"]).optional(),
  activeFromYear: z.number().int().min(2000).max(2100).optional(),
  activeFromMonth: z.number().int().min(1).max(12).optional(),
  activeToYear: z.number().int().min(2000).max(2100).nullable().optional(),
  activeToMonth: z.number().int().min(1).max(12).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

const MergeBody = z.object({
  canonicalId: z.number().int().positive(),
  duplicateId: z.number().int().positive(),
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function getAllPeople() {
  return db.select().from(peopleEntitiesTable).orderBy(asc(peopleEntitiesTable.name));
}

async function getMappingCountForPerson(personId: number): Promise<number> {
  const rows = await db
    .select({ id: categoryMappingsTable.id })
    .from(categoryMappingsTable)
    .where(eq(categoryMappingsTable.personId, personId));
  return rows.length;
}

// ---------------------------------------------------------------------------
// GET /people-entities — list all people
// ---------------------------------------------------------------------------

router.get("/people-entities", requireAuth, async (_req, res): Promise<void> => {
  const rows = await getAllPeople();
  res.json(rows);
});

// ---------------------------------------------------------------------------
// GET /people-entities/duplicates
// IMPORTANT: defined before /:id so Express does not match "duplicates" as an id
// ---------------------------------------------------------------------------

router.get("/people-entities/duplicates", requireAdmin, async (_req, res): Promise<void> => {
  const people = await getAllPeople();
  const groups = new Map<string, typeof people>();

  for (const person of people) {
    const key = normalizeName(person.name);
    const arr = groups.get(key) ?? [];
    arr.push(person);
    groups.set(key, arr);
  }

  const result: Array<{ normalizedName: string; people: typeof people }> = [];
  for (const [normalizedName, members] of groups) {
    if (members.length > 1) {
      result.push({ normalizedName, people: members });
    }
  }

  res.json(result);
});

// ---------------------------------------------------------------------------
// POST /people-entities/merge
// IMPORTANT: defined before /:id
// ---------------------------------------------------------------------------

router.post("/people-entities/merge", requireAdmin, async (req, res): Promise<void> => {
  const parsed = MergeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }
  const { canonicalId, duplicateId } = parsed.data;

  if (canonicalId === duplicateId) {
    res.status(400).json({ error: "O cadastro canônico e o duplicado devem ser diferentes" });
    return;
  }

  const [canonical] = await db
    .select()
    .from(peopleEntitiesTable)
    .where(eq(peopleEntitiesTable.id, canonicalId));
  const [duplicate] = await db
    .select()
    .from(peopleEntitiesTable)
    .where(eq(peopleEntitiesTable.id, duplicateId));

  if (!canonical) {
    res.status(404).json({ error: "Pessoa canônica não encontrada" });
    return;
  }
  if (!duplicate) {
    res.status(404).json({ error: "Pessoa duplicada não encontrada" });
    return;
  }

  // Transfer all category_mappings.person_id from duplicate → canonical
  const transferred = await db
    .update(categoryMappingsTable)
    .set({ personId: canonicalId })
    .where(eq(categoryMappingsTable.personId, duplicateId))
    .returning();

  // Delete the duplicate
  await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, duplicateId));

  // Re-fetch canonical to return fresh data
  const [refreshed] = await db
    .select()
    .from(peopleEntitiesTable)
    .where(eq(peopleEntitiesTable.id, canonicalId));

  res.json({ canonical: refreshed ?? canonical, transferredCount: transferred.length });
});

// ---------------------------------------------------------------------------
// GET /people-entities/:id
// ---------------------------------------------------------------------------

router.get("/people-entities/:id", requireAuth, async (req, res): Promise<void> => {
  const id = parseInt(String(req.params["id"] ?? ""), 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "ID inválido" });
    return;
  }
  const [row] = await db
    .select()
    .from(peopleEntitiesTable)
    .where(eq(peopleEntitiesTable.id, id));
  if (!row) {
    res.status(404).json({ error: "Pessoa não encontrada" });
    return;
  }
  res.json(row);
});

// ---------------------------------------------------------------------------
// POST /people-entities — create (admin)
// Returns 409 if a normalised-name match already exists
// ---------------------------------------------------------------------------

router.post("/people-entities", requireAdmin, async (req, res): Promise<void> => {
  const parsed = CreatePersonBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const normalizedNew = normalizeName(d.name);

  const existing = await getAllPeople();
  const match = existing.find((p) => normalizeName(p.name) === normalizedNew);
  if (match) {
    res.status(409).json({
      error: "Já existe uma pessoa com nome similar cadastrada.",
      existingPerson: match,
    });
    return;
  }

  const [inserted] = await db
    .insert(peopleEntitiesTable)
    .values({
      name: d.name,
      type: d.type,
      activeFromYear: d.activeFromYear,
      activeFromMonth: d.activeFromMonth,
      activeToYear: d.activeToYear ?? null,
      activeToMonth: d.activeToMonth ?? null,
      notes: d.notes ?? null,
    })
    .returning();
  res.status(201).json(inserted);
});

// ---------------------------------------------------------------------------
// PATCH /people-entities/:id — update (admin)
// Returns 409 if renaming would conflict with an existing normalised name
// ---------------------------------------------------------------------------

router.patch("/people-entities/:id", requireAdmin, async (req, res): Promise<void> => {
  const id = parseInt(String(req.params["id"] ?? ""), 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "ID inválido" });
    return;
  }
  const parsed = PatchPersonBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;

  if (d.name !== undefined) {
    const normalizedNew = normalizeName(d.name);
    const existing = await getAllPeople();
    const conflict = existing.find(
      (p) => p.id !== id && normalizeName(p.name) === normalizedNew,
    );
    if (conflict) {
      res.status(409).json({
        error: "Já existe uma pessoa com nome similar cadastrada.",
        existingPerson: conflict,
      });
      return;
    }
  }

  const setFields: Record<string, unknown> = {};
  if (d.name !== undefined) setFields["name"] = d.name;
  if (d.type !== undefined) setFields["type"] = d.type;
  if (d.activeFromYear !== undefined) setFields["activeFromYear"] = d.activeFromYear;
  if (d.activeFromMonth !== undefined) setFields["activeFromMonth"] = d.activeFromMonth;
  if ("activeToYear" in d) setFields["activeToYear"] = d.activeToYear ?? null;
  if ("activeToMonth" in d) setFields["activeToMonth"] = d.activeToMonth ?? null;
  if ("notes" in d) setFields["notes"] = d.notes ?? null;

  if (Object.keys(setFields).length === 0) {
    res.status(400).json({ error: "Nenhum campo para atualizar" });
    return;
  }

  const [updated] = await db
    .update(peopleEntitiesTable)
    .set(setFields as Parameters<typeof db.update>[0] extends infer T ? any : never)
    .where(eq(peopleEntitiesTable.id, id))
    .returning();

  if (!updated) {
    res.status(404).json({ error: "Pessoa não encontrada" });
    return;
  }
  res.json(updated);
});

// ---------------------------------------------------------------------------
// DELETE /people-entities/:id — delete (admin), blocks if linked mappings exist
// ---------------------------------------------------------------------------

router.delete("/people-entities/:id", requireAdmin, async (req, res): Promise<void> => {
  const id = parseInt(String(req.params["id"] ?? ""), 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "ID inválido" });
    return;
  }

  const mappingCount = await getMappingCountForPerson(id);
  if (mappingCount > 0) {
    res.status(409).json({
      error:
        "Esta pessoa possui mapeamentos vinculados e não pode ser excluída diretamente. Use Mesclar ou Inativar.",
      mappingCount,
    });
    return;
  }

  const [deleted] = await db
    .delete(peopleEntitiesTable)
    .where(eq(peopleEntitiesTable.id, id))
    .returning();

  if (!deleted) {
    res.status(404).json({ error: "Pessoa não encontrada" });
    return;
  }
  res.status(204).send();
});

export default router;
