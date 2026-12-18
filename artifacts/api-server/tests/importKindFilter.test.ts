import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { desc, eq, inArray } from "drizzle-orm";
import { db, importsTable } from "@workspace/db";
import app from "../src/app";

const ids: number[] = [];
let cookie = "";
let cashflowId = 0;
let receivablesId = 0;

beforeAll(async () => {
  const login = await request(app).post("/api/auth/login").send({
    email: "demo-admin@atlas-exemplo.com.br",
    password: process.env.ADMIN_PASSWORD ?? "",
  });
  expect(login.status).toBe(200);
  const cookies = login.headers["set-cookie"] as unknown as string[];
  cookie = cookies.find((c) => c.startsWith("demo.sid="))!.split(";")[0]!;
  for (const [index, kind] of (["cashflow_csv", "receivables_xlsx"] as const).entries()) {
    const [row] = await db.insert(importsTable).values({
      kind,
      originalFilename: `kind-filter-${kind}-${Date.now()}`,
      fileHash: `kind-filter-${kind}-${Math.random()}`,
      bytes: 1,
      status: "pending_confirmation",
      importedAt: new Date(`2199-01-0${index + 1}T00:00:00Z`),
    }).returning({ id: importsTable.id });
    ids.push(row!.id);
    if (kind === "cashflow_csv") cashflowId = row!.id;
    else receivablesId = row!.id;
  }
});

afterAll(async () => {
  if (ids.length) await db.delete(importsTable).where(inArray(importsTable.id, ids));
});

describe("GET /imports optional kind filter", () => {
  it.each(["cashflow_csv", "receivables_xlsx"] as const)(
    "filters %s in SQL before the limit, including pending rows",
    async (kind) => {
      const res = await request(app).get(`/api/imports?kind=${kind}&limit=1`).set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0]).toMatchObject({
        id: kind === "cashflow_csv" ? cashflowId : receivablesId,
        kind,
        status: "pending_confirmation",
      });
      const expected = await db.select({ id: importsTable.id }).from(importsTable)
        .where(eq(importsTable.kind, kind)).orderBy(desc(importsTable.importedAt)).limit(25);
      const full = await request(app).get(`/api/imports?kind=${kind}`).set("Cookie", cookie);
      expect(full.body.map((row: { id: number }) => row.id)).toEqual(expected.map((row) => row.id));
      expect(full.body.every((row: { kind: string }) => row.kind === kind)).toBe(true);
    },
  );

  it("preserves the unfiltered endpoint and its default limit", async () => {
    const expected = await db.select({ id: importsTable.id }).from(importsTable)
      .orderBy(desc(importsTable.importedAt)).limit(25);
    const res = await request(app).get("/api/imports").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.map((row: { id: number }) => row.id)).toEqual(expected.map((row) => row.id));
    expect(res.body.slice(0, 2).map((row: { kind: string }) => row.kind))
      .toEqual(["receivables_xlsx", "cashflow_csv"]);
  });

  it("rejects invalid kind without changing authorization", async () => {
    expect((await request(app).get("/api/imports?kind=invalid").set("Cookie", cookie)).status).toBe(400);
    expect((await request(app).get("/api/imports?kind=cashflow_csv")).status).toBe(401);
  });
});
