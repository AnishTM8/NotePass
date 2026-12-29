import { Pool, type QueryResult, type QueryResultRow } from "pg";

declare global {
  // eslint-disable-next-line no-var
  var __notepassDbAppPool: Pool | undefined;
}

/**
 * Returns the singleton PostgreSQL pool for full authenticated application CRUD,
 * file uploads, archiving, and vault reveal operations.
 */
export function getDbAppPool(): Pool {
  if (!globalThis.__notepassDbAppPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL environment variable is not set");
    }

    globalThis.__notepassDbAppPool = new Pool({
      connectionString,
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }

  return globalThis.__notepassDbAppPool;
}

/**
 * Executes a parameterized query against the primary application database pool.
 */
export async function queryApp<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return getDbAppPool().query<T>(text, params);
}
