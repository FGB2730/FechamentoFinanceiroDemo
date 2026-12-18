import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  configureIsolatedTestDatabase,
  resolveIsolatedTestDatabase,
  type TestDatabaseEnvironment,
} from "../src/test-infrastructure/testDatabaseGuard";

const TEST_URL = "postgresql://tester:secret@test-db.internal:5432/demo_test";
const DEV_URL = "postgresql://operator:secret@dev-db.internal:5432/demo_dev";
const PROD_URL = "postgresql://operator:secret@prod-db.internal:5432/demo_prod";

function isolatedEnvironment(
  overrides: Partial<TestDatabaseEnvironment> = {},
): TestDatabaseEnvironment {
  return {
    DEMO_TEST_DB: "1",
    TEST_DATABASE_URL: TEST_URL,
    DATABASE_URL: DEV_URL,
    DEMO_DEVELOPMENT_DATABASE_URL: DEV_URL,
    DEMO_PRODUCTION_DATABASE_URL: PROD_URL,
    NODE_ENV: "test",
    ...overrides,
  };
}

describe("integration test database guard", () => {
  it("global setup routes the Vitest worker to TEST_DATABASE_URL", () => {
    expect(process.env.DEMO_TEST_DB).toBe("1");
    expect(process.env.TEST_DATABASE_URL).toBeTruthy();
    expect(process.env.DATABASE_URL).toBe(process.env.TEST_DATABASE_URL);
  });

  it("resolves an explicitly designated isolated test database", () => {
    expect(resolveIsolatedTestDatabase(isolatedEnvironment())).toBe(TEST_URL);
  });

  it("requires both the explicit signal and the designated URL", () => {
    expect(() =>
      resolveIsolatedTestDatabase(
        isolatedEnvironment({ DEMO_TEST_DB: undefined }),
      ),
    ).toThrow(/DEMO_TEST_DB=1/);
    expect(() =>
      resolveIsolatedTestDatabase(
        isolatedEnvironment({ TEST_DATABASE_URL: undefined }),
      ),
    ).toThrow(/no isolated test database configured/);
  });

  it("never falls back to DATABASE_URL", () => {
    expect(() =>
      resolveIsolatedTestDatabase({
        DEMO_TEST_DB: "1",
        DATABASE_URL: DEV_URL,
        NODE_ENV: "test",
      }),
    ).toThrow(/DATABASE_URL is never used as a test fallback/);
  });

  it("rejects the development database even with different credentials", () => {
    expect(() =>
      resolveIsolatedTestDatabase(
        isolatedEnvironment({
          TEST_DATABASE_URL:
            "postgresql://other-user:other-password@dev-db.internal:5432/demo_dev?sslmode=require",
        }),
      ),
    ).toThrow(/same database as DATABASE_URL/);
  });

  it("rejects the protected development identity independently of DATABASE_URL", () => {
    expect(() =>
      resolveIsolatedTestDatabase(
        isolatedEnvironment({
          DATABASE_URL: undefined,
          TEST_DATABASE_URL:
            "postgresql://other-user:other-password@dev-db.internal:5432/demo_dev",
        }),
      ),
    ).toThrow(/same database as DEMO_DEVELOPMENT_DATABASE_URL/);
  });

  it("rejects the known production database and deployment contexts", () => {
    expect(() =>
      resolveIsolatedTestDatabase(
        isolatedEnvironment({ TEST_DATABASE_URL: PROD_URL }),
      ),
    ).toThrow(/same database as DEMO_PRODUCTION_DATABASE_URL/);
    expect(() =>
      resolveIsolatedTestDatabase(
        isolatedEnvironment({ REPLIT_DEPLOYMENT: "1" }),
      ),
    ).toThrow(/production\/deployment/);
  });

  it("routes database imports to the validated test URL", () => {
    const environment = isolatedEnvironment();
    expect(configureIsolatedTestDatabase(environment)).toBe(TEST_URL);
    expect(environment.DATABASE_URL).toBe(TEST_URL);
  });

  it("is wired globally before suites and keeps files sequential", () => {
    const configSource = readFileSync(
      new URL("../vitest.config.ts", import.meta.url),
      "utf8",
    );
    expect(configSource).toContain(
      'globalSetup: ["./tests/testDatabase.globalSetup.ts"]',
    );
    expect(configSource).toContain("fileParallelism: false");
  });
});
