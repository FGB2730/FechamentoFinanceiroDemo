import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app";
import {
  db,
  auditLogTable,
  manualReceivableAdjustmentsTable,
  monthlyCommentariesTable,
  monthlyBillingsTable,
} from "@workspace/db";
import { and, eq } from "drizzle-orm";

const ADMIN_EMAIL = "demo-admin@atlas-exemplo.com.br";
const VIEWER_EMAIL = "demo-socio@atlas-exemplo.com.br";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const VIEWER_PASSWORD = process.env.VIEWER_PASSWORD ?? "";

async function login(email: string, password: string): Promise<string> {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password })
    .set("Content-Type", "application/json");
  expect(res.status).toBe(200);
  const setCookie = res.headers["set-cookie"];
  const cookies: string[] = Array.isArray(setCookie) ? setCookie : [setCookie as unknown as string];
  const sid = cookies.find((c) => c.startsWith("demo.sid="));
  if (!sid) throw new Error("no session cookie returned from /auth/login");
  return sid.split(";")[0]!;
}

// Admin-only endpoints that must:
//   - return 200 (or non-403) for admin
//   - return 403 for viewer
//   - return 401 for unauthenticated
const ADMIN_ENDPOINTS: Array<{ method: "get" | "post" | "put" | "patch"; path: string; body?: unknown }> = [
  { method: "get", path: "/api/imports" },
  { method: "post", path: "/api/imports/cashflow/preview" },
  { method: "post", path: "/api/imports/cashflow/confirm", body: {} },
  // Pending-import management — admin only
  { method: "get", path: "/api/imports/999999/preview" },
  { method: "post", path: "/api/imports/999999/cancel", body: {} },
  { method: "get", path: "/api/mappings" },
  { method: "post", path: "/api/mappings/bulk", body: { mappings: [] } },
  { method: "get", path: "/api/users" },
  { method: "get", path: "/api/closing/2026/4" },
  // Draft/edited commentary record — admin only
  { method: "get", path: "/api/commentaries/2026/4" },
  { method: "put", path: "/api/commentaries/2092/12", body: { body: "" } },
  { method: "post", path: "/api/commentaries/2092/12/publish", body: {} },
  // Accrual billing draft/edit surface — admin only
  { method: "get", path: "/api/faturamento/2089/12" },
  {
    method: "put",
    path: "/api/faturamento/2089/12",
    body: { servicos: "0.00", produtos: "0.00" },
  },
  // Receivables — admin only
  { method: "get", path: "/api/receivables/imports" },
  { method: "post", path: "/api/receivables/imports/preview", body: {} },
  { method: "post", path: "/api/receivables/imports/confirm", body: { importId: 999999 } },
  { method: "get", path: "/api/receivables/imports/999999/preview" },
  { method: "post", path: "/api/receivables/imports/999999/cancel", body: {} },
  { method: "get", path: "/api/receivables/current" },
  { method: "get", path: "/api/receivables/manual-adjustments" },
  {
    method: "post",
    path: "/api/receivables/manual-adjustments",
    body: {
      clientName: "x",
      description: "x",
      amount: "1.00",
      dueDate: "2026-05-11",
      reason: "x",
    },
  },
  { method: "patch", path: "/api/receivables/manual-adjustments/999999", body: { active: false } },
];

// Endpoints that must work for any authenticated user but require auth.
// Note: /commentaries/:y/:m/published returns 404 when none is published —
// that's still "authenticated access granted", which is what we assert.
const AUTH_ENDPOINTS: Array<{ method: "get"; path: string; allow404?: boolean }> = [
  { method: "get", path: "/api/auth/me" },
  { method: "get", path: "/api/managerial-categories" },
  { method: "get", path: "/api/commentaries/2026/4/published", allow404: true },
  {
    method: "get",
    path: "/api/dashboard/2089/12/faturamento",
    allow404: true,
  },
  {
    method: "get",
    path: "/api/dashboard/2089/12/kpis",
    allow404: true,
  },
  {
    method: "get",
    path: "/api/dashboard/2089/12/receivables",
    allow404: true,
  },
];

// The admin pass over ADMIN_ENDPOINTS genuinely CREATES the manual receivable
// adjustment below — asserting "not 403" means the write actually runs. Left
// behind, that R$ 1,00 row silently inflates the receivables aging baselines in
// any suite that happens to run before the file which truncates the table, so
// the ordering of the whole suite decided whether those tests passed. Clean up
// at module level so this file is self-contained regardless of run order.
afterAll(async () => {
  await db
    .delete(manualReceivableAdjustmentsTable)
    .where(
      and(
        eq(manualReceivableAdjustmentsTable.clientName, "x"),
        eq(manualReceivableAdjustmentsTable.description, "x"),
      ),
    );
  await db
    .delete(monthlyCommentariesTable)
    .where(
      and(
        eq(monthlyCommentariesTable.year, 2092),
        eq(monthlyCommentariesTable.month, 12),
      ),
    );
  await db
    .delete(monthlyBillingsTable)
    .where(
      and(
        eq(monthlyBillingsTable.year, 2089),
        eq(monthlyBillingsTable.month, 12),
      ),
    );
  await db
    .delete(auditLogTable)
    .where(
      and(
        eq(auditLogTable.entity, "monthly_billing"),
        eq(auditLogTable.entityId, "2089-12"),
      ),
    );
});

describe("RBAC: viewer cannot access admin-only endpoints", () => {
  let adminCookie = "";
  let viewerCookie = "";

  beforeAll(async () => {
    if (!ADMIN_PASSWORD || !VIEWER_PASSWORD) {
      throw new Error("ADMIN_PASSWORD and VIEWER_PASSWORD must be set in env for permission tests");
    }
    adminCookie = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
    viewerCookie = await login(VIEWER_EMAIL, VIEWER_PASSWORD);
  });

  for (const ep of ADMIN_ENDPOINTS) {
    it(`viewer ${ep.method.toUpperCase()} ${ep.path} -> 403`, async () => {
      const r = request(app)[ep.method](ep.path).set("Cookie", viewerCookie);
      const res = await (ep.body !== undefined ? r.send(ep.body as object) : r);
      expect(res.status).toBe(403);
      expect(res.body?.error).toMatch(/administrador/i);
    });

    it(`unauthenticated ${ep.method.toUpperCase()} ${ep.path} -> 401`, async () => {
      const r = request(app)[ep.method](ep.path);
      const res = await (ep.body !== undefined ? r.send(ep.body as object) : r);
      expect(res.status).toBe(401);
    });

    it(`admin ${ep.method.toUpperCase()} ${ep.path} -> not 401/403`, async () => {
      const r = request(app)[ep.method](ep.path).set("Cookie", adminCookie);
      const res = await (ep.body !== undefined ? r.send(ep.body as object) : r);
      expect(res.status).not.toBe(401);
      expect(res.status).not.toBe(403);
    });
  }

  for (const ep of AUTH_ENDPOINTS) {
    it(`viewer ${ep.method.toUpperCase()} ${ep.path} -> 200${ep.allow404 ? " or 404" : ""}`, async () => {
      const res = await request(app)[ep.method](ep.path).set("Cookie", viewerCookie);
      const acceptable = ep.allow404 ? [200, 404] : [200];
      expect(acceptable).toContain(res.status);
      // Critically: viewer must never receive 401 or 403 on these paths.
      expect(res.status).not.toBe(401);
      expect(res.status).not.toBe(403);
    });
    it(`unauthenticated ${ep.method.toUpperCase()} ${ep.path} -> 401`, async () => {
      const res = await request(app)[ep.method](ep.path);
      expect(res.status).toBe(401);
    });
  }

  // Belt-and-braces: viewer GETting the draft endpoint must NEVER leak any
  // commentary content, even by accident — must be 403 with no body fields.
  it("viewer GET /api/commentaries/:y/:m (draft endpoint) leaks nothing", async () => {
    const res = await request(app)
      .get("/api/commentaries/2026/4")
      .set("Cookie", viewerCookie);
    expect(res.status).toBe(403);
    expect(res.body?.generatedCommentary).toBeUndefined();
    expect(res.body?.editedCommentary).toBeUndefined();
    expect(res.body?.publishedCommentary).toBeUndefined();
  });

  // Lock the published response shape so a future change can't accidentally
  // start returning generated_/edited_ bodies through the viewer-facing path.
  it("admin GET /api/commentaries/:y/:m/published returns ONLY published fields when 200", async () => {
    const res = await request(app)
      .get("/api/commentaries/2026/4/published")
      .set("Cookie", adminCookie);
    if (res.status === 404) return; // None published yet — endpoint shape is exercised in the 200 branch when seeded.
    expect(res.status).toBe(200);
    const allowed = new Set(["year", "month", "publishedCommentary", "publishedAt"]);
    for (const k of Object.keys(res.body ?? {})) {
      expect(allowed.has(k)).toBe(true);
    }
    expect(res.body.generatedCommentary).toBeUndefined();
    expect(res.body.editedCommentary).toBeUndefined();
    expect(res.body.status).toBeUndefined();
    expect(res.body.editedBy).toBeUndefined();
  });
});
