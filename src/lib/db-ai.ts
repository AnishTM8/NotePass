import { Pool, type QueryResult, type QueryResultRow } from "pg";

declare global {
  // eslint-disable-next-line no-var
  var __notepassDbAiPool: Pool | undefined;
}

/**
 * Returns the singleton PostgreSQL pool using the restricted `notepass_ai_reader`
 * role (SELECT only on docs_assets.*, app.companies, and vault.ai_company_metadata).
 * Zero access to vault.secrets, vault.metadata, app.users, or app.audit_logs.
 */
export function getDbAiPool(): Pool {
  if (!globalThis.__notepassDbAiPool) {
    const connectionString = process.env.AI_DATABASE_URL;
    if (!connectionString) {
      throw new Error("AI_DATABASE_URL environment variable is not set");
    }

    globalThis.__notepassDbAiPool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }

  return globalThis.__notepassDbAiPool;
}

/**
 * Executes a read-only query against the restricted AI database pool.
 */
export async function queryAi<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return getDbAiPool().query<T>(text, params);
}
