import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import argon2 from "argon2";
import { db, usersTable } from "@workspace/db";
import { LoginBody, LoginResponse, GetMeResponse } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";

const router: IRouter = Router();

router.post("/auth/login", async (req, res): Promise<void> => {
  const parsed = LoginBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Credenciais inválidas" });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const [user] = await db.select().from(usersTable).where(eq(usersTable.email, email));

  if (!user || !user.isActive) {
    req.log.warn({ email }, "login: unknown or inactive user");
    res.status(401).json({ error: "E-mail ou senha incorretos" });
    return;
  }

  let ok = false;
  try {
    ok = await argon2.verify(user.passwordHash, parsed.data.password);
  } catch (err) {
    req.log.error({ err }, "argon2 verify failed");
  }

  if (!ok) {
    res.status(401).json({ error: "E-mail ou senha incorretos" });
    return;
  }

  req.session.userId = user.id;
  req.session.save((err) => {
    if (err) {
      req.log.error({ err }, "session save failed");
      res.status(500).json({ error: "Falha ao iniciar sessão" });
      return;
    }
    const payload = LoginResponse.parse({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    });
    res.json(payload);
  });
});

router.post("/auth/logout", (req, res): void => {
  req.session.destroy((err) => {
    if (err) {
      req.log.error({ err }, "session destroy failed");
      res.status(500).json({ error: "Falha ao encerrar sessão" });
      return;
    }
    res.clearCookie("demo.sid", { path: "/" });
    res.status(204).end();
  });
});

router.get("/auth/me", requireAuth, (req, res): void => {
  const u = req.currentUser!;
  res.json(
    GetMeResponse.parse({ id: u.id, email: u.email, name: u.name, role: u.role }),
  );
});

export default router;
