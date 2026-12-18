import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import {
  auditLogTable,
  cashAccountsTable,
  cashBalancesTable,
  db,
  importsTable,
  investmentPositionsTable,
  investmentProductsTable,
  monthlyCommentariesTable,
  monthlyBillingsTable,
  periodEventsTable,
  periodsTable,
} from "@workspace/db";
import app from "../src/app";

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const VIEWER_PASSWORD = process.env.VIEWER_PASSWORD ?? "";
const TEST_YEAR = 2080;
const TEST_MONTH = 11;
const COMMENTARY_URL = `/api/commentaries/${TEST_YEAR}/${TEST_MONTH}`;
const PUBLISH_URL = `${COMMENTARY_URL}/publish`;
const PUBLISHED_URL = `${COMMENTARY_URL}/published`;
const CLOSING_URL = `/api/closing/${TEST_YEAR}/${TEST_MONTH}/publish`;
const ENTITY_ID = `${TEST_YEAR}-${String(TEST_MONTH).padStart(2, "0")}`;
const EMPTY_BODY_ERROR = "Escreva o resumo antes de publicar.";
const CLOSING_GATE_ERROR =
  "Publique o comentário analítico do mês antes de publicar o fechamento.";
const IMPORT_FILENAME = `MONTHLY-COMMENTARY-TEST-${TEST_YEAR}-${TEST_MONTH}.csv`;

let adminCookie = "";
let viewerCookie = "";
let adminUserId = 0;
let createdCashBalanceIds: {
  cashAccountId: number;
  year: number;
  month: number;
}[] = [];
let createdInvestmentPositionIds: {
  investmentProductId: number;
  year: number;
  month: number;
}[] = [];
let createdImportIds: number[] = [];

async function login(email: string, password: string): Promise<string> {
  const response = await request(app)
    .post("/api/auth/login")
    .set("Content-Type", "application/json")
    .send({ email, password });
  expect(response.status).toBe(200);
  const setCookie = response.headers["set-cookie"];
  const cookies: string[] = Array.isArray(setCookie)
    ? setCookie
    : [setCookie as unknown as string];
  const sid = cookies.find((cookie) => cookie.startsWith("demo.sid="));
  if (!sid) throw new Error("no session cookie");
  return sid.split(";")[0]!;
}

async function cleanup(): Promise<void> {
  await db.delete(monthlyBillingsTable).where(and(eq(monthlyBillingsTable.year, TEST_YEAR), eq(monthlyBillingsTable.month, TEST_MONTH)));
  await db
    .delete(auditLogTable)
    .where(
      and(
        eq(auditLogTable.entity, "period"),
        eq(auditLogTable.entityId, ENTITY_ID),
      ),
    );
  await db
    .delete(periodEventsTable)
    .where(
      and(
        eq(periodEventsTable.year, TEST_YEAR),
        eq(periodEventsTable.month, TEST_MONTH),
      ),
    );
  await db
    .delete(monthlyCommentariesTable)
    .where(
      and(
        eq(monthlyCommentariesTable.year, TEST_YEAR),
        eq(monthlyCommentariesTable.month, TEST_MONTH),
      ),
    );
  if (createdCashBalanceIds.length > 0) {
    for (const id of createdCashBalanceIds) {
      await db
        .delete(cashBalancesTable)
        .where(
          and(
            eq(cashBalancesTable.cashAccountId, id.cashAccountId),
            eq(cashBalancesTable.year, id.year),
            eq(cashBalancesTable.month, id.month),
          ),
        );
    }
    createdCashBalanceIds = [];
  }
  if (createdInvestmentPositionIds.length > 0) {
    for (const id of createdInvestmentPositionIds) {
      await db
        .delete(investmentPositionsTable)
        .where(
          and(
            eq(
              investmentPositionsTable.investmentProductId,
              id.investmentProductId,
            ),
            eq(investmentPositionsTable.year, id.year),
            eq(investmentPositionsTable.month, id.month),
          ),
        );
    }
    createdInvestmentPositionIds = [];
  }
  await db
    .delete(periodsTable)
    .where(
      and(
        eq(periodsTable.year, TEST_YEAR),
        eq(periodsTable.month, TEST_MONTH),
      ),
    );
  if (createdImportIds.length > 0) {
    await db.delete(importsTable).where(inArray(importsTable.id, createdImportIds));
    createdImportIds = [];
  }
}

async function saveDraft(body: string) {
  return request(app)
    .put(COMMENTARY_URL)
    .set("Cookie", adminCookie)
    .send({ body });
}

function isActiveForTestPeriod(row: {
  activeFromYear: number;
  activeFromMonth: number;
  activeToYear: number | null;
  activeToMonth: number | null;
}): boolean {
  const period = TEST_YEAR * 100 + TEST_MONTH;
  const start = row.activeFromYear * 100 + row.activeFromMonth;
  const end =
    row.activeToYear == null || row.activeToMonth == null
      ? Number.POSITIVE_INFINITY
      : row.activeToYear * 100 + row.activeToMonth;
  return start <= period && period <= end;
}

async function seedCompliantTechnicalSnapshot(): Promise<void> {
  await db.insert(monthlyBillingsTable).values({ year: TEST_YEAR, month: TEST_MONTH, servicos: "0.00", produtos: "0.00" });
  const accounts = (await db.select().from(cashAccountsTable)).filter(
    (account) => account.includedInCashflowTotal && isActiveForTestPeriod(account),
  );
  expect(accounts.length).toBeGreaterThan(0);
  const insertedCashBalances = await db
    .insert(cashBalancesTable)
    .values(
      accounts.map((account) => ({
        cashAccountId: account.id,
        year: TEST_YEAR,
        month: TEST_MONTH,
        balance: "0.00",
        enteredBy: adminUserId,
      })),
    )
    .returning({
      cashAccountId: cashBalancesTable.cashAccountId,
      year: cashBalancesTable.year,
      month: cashBalancesTable.month,
    });
  createdCashBalanceIds.push(...insertedCashBalances);

  const products = (await db.select().from(investmentProductsTable)).filter(
    isActiveForTestPeriod,
  );
  if (products.length > 0) {
    const insertedInvestmentPositions = await db
      .insert(investmentPositionsTable)
      .values(
        products.map((product) => ({
          investmentProductId: product.id,
          year: TEST_YEAR,
          month: TEST_MONTH,
          grossValue: "0.00",
          irProvision: "0.00",
          netValue: "0.00",
          monthYield: "0.00",
          enteredBy: adminUserId,
        })),
      )
      .returning({
        investmentProductId: investmentPositionsTable.investmentProductId,
        year: investmentPositionsTable.year,
        month: investmentPositionsTable.month,
      });
    createdInvestmentPositionIds.push(...insertedInvestmentPositions);
  }

  const insertedImports = await db
    .insert(importsTable)
    .values({
      kind: "cashflow_csv",
      originalFilename: IMPORT_FILENAME,
      fileHash: `${IMPORT_FILENAME}-hash`,
      bytes: 1,
      rowCount: 0,
      importedBy: adminUserId,
      status: "success",
      coveredPeriods: [{ year: TEST_YEAR, month: TEST_MONTH }],
      rawPayload: {
        parsed: {
          monthlyTotals: [
            {
              year: TEST_YEAR,
              month: TEST_MONTH,
              saldoInicialCaixa: "0.00",
              saldoFinalCaixa: "0.00",
            },
          ],
        },
      },
    })
    .returning({ id: importsTable.id });
  createdImportIds.push(...insertedImports.map((row) => row.id));
}

beforeAll(async () => {
  if (!ADMIN_PASSWORD || !VIEWER_PASSWORD) {
    throw new Error("ADMIN_PASSWORD and VIEWER_PASSWORD must be set");
  }
  adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
  const me = await request(app).get("/api/auth/me").set("Cookie", adminCookie);
  adminUserId = me.body.id as number;
  await cleanup();
});

afterAll(async () => {
  await cleanup();
});

describe("monthly commentary write RBAC and validation", () => {
  it("rejects viewer and unauthenticated writes", async () => {
    const viewerPut = await request(app)
      .put(COMMENTARY_URL)
      .set("Cookie", viewerCookie)
      .send({ body: "Interno" });
    const viewerPublish = await request(app)
      .post(PUBLISH_URL)
      .set("Cookie", viewerCookie)
      .send({});
    const anonymousPut = await request(app)
      .put(COMMENTARY_URL)
      .send({ body: "Interno" });
    const anonymousPublish = await request(app).post(PUBLISH_URL).send({});

    expect(viewerPut.status).toBe(403);
    expect(viewerPublish.status).toBe(403);
    expect(anonymousPut.status).toBe(401);
    expect(anonymousPublish.status).toBe(401);
  });

  it("rejects invalid periods and extra body fields", async () => {
    const badPeriod = await request(app)
      .put("/api/commentaries/1999/13")
      .set("Cookie", adminCookie)
      .send({ body: "Texto" });
    const fractionalPeriod = await request(app)
      .put(`/api/commentaries/${TEST_YEAR}/11.5`)
      .set("Cookie", adminCookie)
      .send({ body: "Texto" });
    const extraPut = await request(app)
      .put(COMMENTARY_URL)
      .set("Cookie", adminCookie)
      .send({ body: "Texto", generatedCommentary: "não permitido" });
    const extraPublish = await request(app)
      .post(PUBLISH_URL)
      .set("Cookie", adminCookie)
      .send({ force: true });

    expect(badPeriod.status).toBe(400);
    expect(badPeriod.body).toEqual({ error: "Período inválido" });
    expect(fractionalPeriod.status).toBe(400);
    expect(fractionalPeriod.body).toEqual({ error: "Período inválido" });
    expect(extraPut.status).toBe(400);
    expect(extraPublish.status).toBe(400);
  });
});

describe("monthly commentary draft and publish lifecycle", () => {
  it("upserts a trimmed draft and allows clearing it", async () => {
    await cleanup();

    const created = await saveDraft("  Resumo operacional do mês.  ");
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({
      year: TEST_YEAR,
      month: TEST_MONTH,
      editedCommentary: "Resumo operacional do mês.",
      publishedCommentary: null,
      status: "edited",
      editedBy: adminUserId,
      generator: "rule_based",
    });

    const cleared = await saveDraft("   ");
    expect(cleared.status).toBe(200);
    expect(cleared.body.editedCommentary).toBe("");
    expect(cleared.body.status).toBe("edited");
    expect(cleared.body.publishedCommentary).toBeNull();
  });

  it("returns 422 with the exact pt-BR message for an empty draft", async () => {
    await cleanup();
    await saveDraft("  ");

    const response = await request(app)
      .post(PUBLISH_URL)
      .set("Cookie", adminCookie)
      .send({});

    expect(response.status).toBe(422);
    expect(response.body).toEqual({ error: EMPTY_BODY_ERROR });
  });

  it("publishes the edited body and exposes only the public whitelist", async () => {
    await cleanup();
    await db.insert(periodsTable).values({
      year: TEST_YEAR,
      month: TEST_MONTH,
      state: "published",
      publishedBy: adminUserId,
      publishedAt: new Date(),
    });
    await saveDraft("Texto executivo aprovado.");

    const response = await request(app)
      .post(PUBLISH_URL)
      .set("Cookie", adminCookie)
      .send({});

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      editedCommentary: "Texto executivo aprovado.",
      publishedCommentary: "Texto executivo aprovado.",
      status: "published",
      publishedBy: adminUserId,
    });
    expect(response.body.publishedAt).toBeTruthy();

    const viewer = await request(app)
      .get(PUBLISHED_URL)
      .set("Cookie", viewerCookie);
    expect(viewer.status).toBe(200);
    expect(Object.keys(viewer.body).sort()).toEqual(
      ["month", "publishedAt", "publishedCommentary", "year"].sort(),
    );
    expect(viewer.body.publishedCommentary).toBe("Texto executivo aprovado.");
  });

  it("preserves the public snapshot after editing and replaces it only on republish", async () => {
    await cleanup();
    await db.insert(periodsTable).values({
      year: TEST_YEAR,
      month: TEST_MONTH,
      state: "published",
      publishedBy: adminUserId,
      publishedAt: new Date(),
    });
    await saveDraft("Primeira versão publicada.");
    expect(
      (await request(app).post(PUBLISH_URL).set("Cookie", adminCookie).send({}))
        .status,
    ).toBe(200);

    const edited = await saveDraft("Segunda versão em revisão.");
    expect(edited.status).toBe(200);
    expect(edited.body.status).toBe("edited");
    expect(edited.body.publishedCommentary).toBe("Primeira versão publicada.");

    const stillPublic = await request(app)
      .get(PUBLISHED_URL)
      .set("Cookie", viewerCookie);
    expect(stillPublic.status).toBe(200);
    expect(stillPublic.body.publishedCommentary).toBe(
      "Primeira versão publicada.",
    );

    const republished = await request(app)
      .post(PUBLISH_URL)
      .set("Cookie", adminCookie)
      .send({});
    expect(republished.status).toBe(200);
    expect(republished.body.status).toBe("published");
    expect(republished.body.publishedCommentary).toBe(
      "Segunda versão em revisão.",
    );
  });

  it("allows only one of two concurrent publish requests to transition", async () => {
    await cleanup();
    await saveDraft("Publicação concorrente.");

    const [first, second] = await Promise.all([
      request(app).post(PUBLISH_URL).set("Cookie", adminCookie).send({}),
      request(app).post(PUBLISH_URL).set("Cookie", adminCookie).send({}),
    ]);

    expect([first.status, second.status].sort()).toEqual([200, 409]);
  });
});

describe("closing publication gate integration", () => {
  it("fails before commentary publication and succeeds immediately after it", async () => {
    await cleanup();
    await db.insert(periodsTable).values({
      year: TEST_YEAR,
      month: TEST_MONTH,
      state: "validated",
      validatedBy: adminUserId,
      validatedAt: new Date("2080-12-01T12:00:00Z"),
    });
    await seedCompliantTechnicalSnapshot();
    await saveDraft("Comentário que libera o fechamento.");

    const blocked = await request(app)
      .post(CLOSING_URL)
      .set("Cookie", adminCookie);
    expect(blocked.status).toBe(422);
    expect(blocked.body.error).toBe(CLOSING_GATE_ERROR);

    const commentary = await request(app)
      .post(PUBLISH_URL)
      .set("Cookie", adminCookie)
      .send({});
    expect(commentary.status).toBe(200);

    const published = await request(app)
      .post(CLOSING_URL)
      .set("Cookie", adminCookie);
    expect(published.status).toBe(200);
    expect(published.body.state).toBe("published");
  });

  it("blocks closing again after a published commentary is edited until republish", async () => {
    await cleanup();
    await db.insert(periodsTable).values({
      year: TEST_YEAR,
      month: TEST_MONTH,
      state: "validated",
      validatedBy: adminUserId,
      validatedAt: new Date("2080-12-01T12:00:00Z"),
    });
    await seedCompliantTechnicalSnapshot();
    await saveDraft("Primeira versão aprovada.");
    const firstPublish = await request(app)
      .post(PUBLISH_URL)
      .set("Cookie", adminCookie)
      .send({});
    expect(firstPublish.status).toBe(200);

    const edited = await saveDraft("Segunda versão aguardando republicação.");
    expect(edited.status).toBe(200);
    expect(edited.body.status).toBe("edited");
    expect(edited.body.publishedCommentary).toBe("Primeira versão aprovada.");

    const blocked = await request(app)
      .post(CLOSING_URL)
      .set("Cookie", adminCookie);
    expect(blocked.status).toBe(422);
    expect(blocked.body.error).toBe(CLOSING_GATE_ERROR);

    const republished = await request(app)
      .post(PUBLISH_URL)
      .set("Cookie", adminCookie)
      .send({});
    expect(republished.status).toBe(200);
    expect(republished.body.publishedCommentary).toBe(
      "Segunda versão aguardando republicação.",
    );

    const published = await request(app)
      .post(CLOSING_URL)
      .set("Cookie", adminCookie);
    expect(published.status).toBe(200);
  });
});