const ABORT_PREFIX = "Integration tests aborted:";

export interface TestDatabaseEnvironment {
  TEST_DATABASE_URL?: string;
  DATABASE_URL?: string;
  DEMO_DEVELOPMENT_DATABASE_URL?: string;
  DEMO_TEST_DB?: string;
  DEMO_PRODUCTION_DATABASE_URL?: string;
  NODE_ENV?: string;
  REPLIT_DEPLOYMENT?: string;
  REPLIT_DEPLOYMENT_ID?: string;
}

type DatabaseTarget = {
  hostname: string;
  port: string;
  database: string;
};

function abort(reason: string): never {
  throw new Error(`${ABORT_PREFIX} ${reason}`);
}

function parsePostgresTarget(label: string, connectionString: string): DatabaseTarget {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    abort(`${label} is not a valid PostgreSQL connection URL.`);
  }

  if (!["postgres:", "postgresql:"].includes(url.protocol)) {
    abort(`${label} is not a PostgreSQL connection URL.`);
  }

  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  if (!url.hostname || !database) {
    abort(`${label} must identify a PostgreSQL host and database.`);
  }

  return {
    hostname: url.hostname.toLowerCase(),
    port: url.port || "5432",
    database,
  };
}

function targetsMatch(left: DatabaseTarget, right: DatabaseTarget): boolean {
  return (
    left.hostname === right.hostname &&
    left.port === right.port &&
    left.database === right.database
  );
}

function assertDifferentTarget(
  testTarget: DatabaseTarget,
  protectedLabel: string,
  protectedUrl: string | undefined,
): void {
  if (!protectedUrl) return;
  const protectedTarget = parsePostgresTarget(protectedLabel, protectedUrl);
  if (targetsMatch(testTarget, protectedTarget)) {
    abort(
      `TEST_DATABASE_URL points to the same database as ${protectedLabel}. ` +
        "Refusing to run against an operator database.",
    );
  }
}

export function resolveIsolatedTestDatabase(
  environment: TestDatabaseEnvironment,
): string {
  if (environment.DEMO_TEST_DB !== "1") {
    abort(
      "set DEMO_TEST_DB=1 and TEST_DATABASE_URL to an isolated test database. " +
        "Refusing to run against the development database to protect operator data.",
    );
  }

  if (!environment.TEST_DATABASE_URL) {
    abort(
      "no isolated test database configured. Set TEST_DATABASE_URL; " +
        "DATABASE_URL is never used as a test fallback.",
    );
  }

  if (
    environment.NODE_ENV === "production" ||
    environment.REPLIT_DEPLOYMENT ||
    environment.REPLIT_DEPLOYMENT_ID
  ) {
    abort("a production/deployment environment was detected.");
  }

  const testTarget = parsePostgresTarget(
    "TEST_DATABASE_URL",
    environment.TEST_DATABASE_URL,
  );
  assertDifferentTarget(testTarget, "DATABASE_URL", environment.DATABASE_URL);
  assertDifferentTarget(
    testTarget,
    "DEMO_DEVELOPMENT_DATABASE_URL",
    environment.DEMO_DEVELOPMENT_DATABASE_URL,
  );
  assertDifferentTarget(
    testTarget,
    "DEMO_PRODUCTION_DATABASE_URL",
    environment.DEMO_PRODUCTION_DATABASE_URL,
  );

  return environment.TEST_DATABASE_URL;
}

export function configureIsolatedTestDatabase(
  environment: TestDatabaseEnvironment,
): string {
  const testDatabaseUrl = resolveIsolatedTestDatabase(environment);
  environment.DATABASE_URL = testDatabaseUrl;
  return testDatabaseUrl;
}