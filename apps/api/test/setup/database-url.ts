/** The integration-test database. Never the development database. */
export function testDatabaseUrl(): string {
  const explicit = process.env.TEST_DATABASE_URL;
  if (explicit) return explicit;
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error('Set TEST_DATABASE_URL (or DATABASE_URL) to run integration tests');
  const url = new URL(base);
  url.pathname = '/mediagent_test';
  return url.toString();
}
