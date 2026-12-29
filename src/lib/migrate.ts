import { promises as fs } from "node:fs";
import path from "node:path";
import { getDbAppPool } from "./db-app";

let migrationPromise: Promise<void> | null = null;

/**
 * Applies any unapplied SQL files in `db/migrations/` in lexical order.
 * Safe to run concurrently or repeatedly on existing Postgres volumes.
 */
export async function runMigrations(): Promise<void> {
  if (migrationPromise) {
    return migrationPromise;
  }

  migrationPromise = (async () => {
    const migrationsDir = path.join(process.cwd(), "db", "migrations");
    let files: string[];
    try {
      files = (await fs.readdir(migrationsDir))
        .filter((f) => f.endsWith(".sql"))
        .sort();
    } catch {
      return;
    }

    if (files.length === 0) return;

    const pool = getDbAppPool();
    const client = await pool.connect();

    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS app.schema_migrations (
          version TEXT PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `);

      const appliedRes = await client.query<{ version: string }>(
        "SELECT version FROM app.schema_migrations"
      );
      const applied = new Set(appliedRes.rows.map((r) => r.version));

      for (const file of files) {
        if (applied.has(file)) continue;

        const sql = await fs.readFile(path.join(migrationsDir, file), "utf8");
        await client.query("BEGIN");
        try {
          await client.query(sql);
          await client.query(
            "INSERT INTO app.schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING",
            [file]
          );
          await client.query("COMMIT");
          console.log(`[notepass] Applied migration: ${file}`);
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        }
      }
    } finally {
      client.release();
    }
  })();

  try {
    await migrationPromise;
  } catch (err) {
    migrationPromise = null;
    throw err;
  }
}
