import { Router, type IRouter } from "express";
import argon2 from "argon2";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, usersTable } from "@workspace/db";
import { ListUsersResponse } from "@workspace/api-zod";
import { requireAdmin } from "../middlewares/auth";

const router: IRouter = Router();

const CreateUserBody = z.object({
  name: z.string().trim().min(1, "Nome é obrigatório").max(120),
  email: z.string().trim().toLowerCase().email("E-mail inválido"),
  password: z.string().min(8, "A senha deve ter pelo menos 8 caracteres").max(200),
  role: z.enum(["admin", "viewer"]),
});

const UpdateUserPasswordBody = z.object({
  password: z.string().min(8, "A senha deve ter pelo menos 8 caracteres").max(200),
});

async function getUserSummary(id: number) {
  const [user] = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      name: usersTable.name,
      role: usersTable.role,
      isActive: usersTable.isActive,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable)
    .where(eq(usersTable.id, id));
  return user;
}

router.get("/users", requireAdmin, async (_req, res): Promise<void> => {
  const rows = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      name: usersTable.name,
      role: usersTable.role,
      isActive: usersTable.isActive,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable)
    .orderBy(usersTable.email);
  res.json(ListUsersResponse.parse(rows));
});

router.post("/users", requireAdmin, async (req, res): Promise<void> => {
  const parsed = CreateUserBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }

  const { name, email, password, role } = parsed.data;
  const existing = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.email, email));
  if (existing.length > 0) {
    res.status(409).json({ error: "Já existe um usuário com este e-mail" });
    return;
  }

  const passwordHash = await argon2.hash(password);
  const [created] = await db
    .insert(usersTable)
    .values({ name, email, passwordHash, role, isActive: true })
    .returning({ id: usersTable.id });
  const summary = created ? await getUserSummary(created.id) : undefined;

  if (!summary) {
    res.status(500).json({ error: "Não foi possível criar o usuário" });
    return;
  }

  res.status(201).json(summary);
});

router.patch("/users/:id/password", requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ error: "ID de usuário inválido" });
    return;
  }

  const parsed = UpdateUserPasswordBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }

  const [existing] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Usuário não encontrado" });
    return;
  }

  await db
    .update(usersTable)
    .set({ passwordHash: await argon2.hash(parsed.data.password) })
    .where(eq(usersTable.id, id));

  const summary = await getUserSummary(id);
  if (!summary) {
    res.status(404).json({ error: "Usuário não encontrado" });
    return;
  }

  res.json(summary);
});

export default router;
