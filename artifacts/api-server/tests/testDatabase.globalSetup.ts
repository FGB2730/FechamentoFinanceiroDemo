import { configureIsolatedTestDatabase } from "../src/test-infrastructure/testDatabaseGuard";

export default function setup(): void {
  configureIsolatedTestDatabase(process.env);
}