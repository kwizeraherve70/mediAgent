import { execFileSync } from 'node:child_process';
import path from 'node:path';

import pg from 'pg';

import { testDatabaseUrl } from './database-url';

/** Runs once before all test files: creates the test database if needed and applies migrations. */
export default async function globalSetup(): Promise<void> {
  const url = new URL(testDatabaseUrl());
  const databaseName = url.pathname.slice(1);
  if (!/^[a-z0-9_]+$/.test(databaseName) || !databaseName.includes('test')) {
    throw new Error(
      `Refusing to use "${databaseName}" as a test database (name must contain "test")`,
    );
  }

  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const client = new pg.Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      databaseName,
    ]);
    if (!rowCount) await client.query(`CREATE DATABASE "${databaseName}"`);
    // Concurrency tests make Postgres break deadlocks between racing inserts; the default 1 s
    // check per deadlock adds up past test timeouts on slow CI runners. Needs superuser (true for
    // the Docker and CI databases); otherwise keep the default.
    await client
      .query(`ALTER DATABASE "${databaseName}" SET deadlock_timeout = '100ms'`)
      .catch(() => undefined);
  } finally {
    await client.end();
  }

  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: path.resolve(import.meta.dirname, '../../../../packages/db'),
    env: { ...process.env, DATABASE_URL: url.toString() },
    stdio: 'pipe',
  });
}
