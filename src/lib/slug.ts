import { queryApp } from "./db-app";

export function toSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export interface CompanyRow {
  id: string;
  name: string;
  slug: string;
  notes: string | null;
  is_archived: boolean;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export async function resolveCompanyBySlug(
  slug: string,
  includeArchived = false
): Promise<CompanyRow | null> {
  const res = await queryApp<CompanyRow>(
    `SELECT id, name, slug, notes, is_archived, archived_at, created_at, updated_at
     FROM app.companies
     WHERE slug = $1 ${includeArchived ? "" : "AND is_archived = FALSE"}
     LIMIT 1`,
    [slug]
  );
  return res.rows[0] ?? null;
}
