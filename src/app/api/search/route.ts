import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { queryAi } from "@/lib/db-ai";

export const dynamic = "force-dynamic";

interface SearchResultItem {
  type: "company" | "doc" | "asset" | "vault";
  id: string;
  title: string;
  subtitle: string | null;
  companyId: string;
  companyName: string;
  companySlug: string;
  score: number;
}

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req.headers);

    const { searchParams } = new URL(req.url);
    const q = (searchParams.get("q") || "").trim();
    const companyId = searchParams.get("companyId")?.trim() || null;

    if (!q || q.length < 2) {
      return NextResponse.json({ results: [] });
    }

    // Tokenize for word-order-independent + typo-tolerant matching
    const tokens = q
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
      .slice(0, 6);

    const [companiesRes, docsRes, assetsRes, vaultRes] = await Promise.all([
      queryAi<{
        id: string;
        name: string;
        slug: string;
        notes: string | null;
        score: number;
      }>(
        `SELECT
           c.id,
           c.name,
           c.slug,
           c.notes,
           GREATEST(
             ts_rank_cd(to_tsvector('english', c.name || ' ' || coalesce(c.notes, '')), websearch_to_tsquery('english', $1)),
             word_similarity($1, c.name || ' ' || coalesce(c.notes, ''))
           ) AS score
         FROM app.companies c
         WHERE c.is_archived = FALSE
           AND ($2::uuid IS NULL OR c.id = $2::uuid)
           AND (
             to_tsvector('english', c.name || ' ' || coalesce(c.notes, '')) @@ websearch_to_tsquery('english', $1)
             OR word_similarity($1, c.name) > 0.3
             OR c.name % $1
           )
         ORDER BY score DESC
         LIMIT 8`,
        [q, companyId]
      ),
      queryAi<{
        id: string;
        title: string;
        folder_path: string;
        company_id: string;
        company_name: string;
        company_slug: string;
        score: number;
      }>(
        `SELECT
           d.id,
           d.title,
           d.folder_path,
           c.id AS company_id,
           c.name AS company_name,
           c.slug AS company_slug,
           (
             ts_rank_cd(
               setweight(to_tsvector('english', c.name), 'A') || d.search_vector,
               websearch_to_tsquery('english', $1)
             ) * 2.0
             + word_similarity($1, c.name || ' ' || d.title)
             + (
               SELECT COALESCE(AVG(word_similarity(t, c.name || ' ' || d.title || ' ' || left(d.content_md, 500))), 0)
               FROM unnest($3::text[]) AS t
             )
           ) AS score
         FROM docs_assets.docs d
         INNER JOIN app.companies c ON c.id = d.company_id
         WHERE d.is_archived = FALSE
           AND c.is_archived = FALSE
           AND ($2::uuid IS NULL OR c.id = $2::uuid)
           AND (
             (setweight(to_tsvector('english', c.name), 'A') || d.search_vector) @@ websearch_to_tsquery('english', $1)
             OR word_similarity($1, c.name || ' ' || d.title) > 0.25
             OR EXISTS (
               SELECT 1 FROM unnest($3::text[]) AS t
               WHERE word_similarity(t, c.name || ' ' || d.title) > 0.45
             )
           )
         ORDER BY score DESC
         LIMIT 15`,
        [q, companyId, tokens.length ? tokens : [q]]
      ),
      queryAi<{
        id: string;
        name: string;
        asset_type: string;
        hostname: string | null;
        company_id: string;
        company_name: string;
        company_slug: string;
        score: number;
      }>(
        `SELECT
           a.id,
           a.name,
           a.asset_type,
           a.hostname,
           c.id AS company_id,
           c.name AS company_name,
           c.slug AS company_slug,
           (
             ts_rank_cd(
               to_tsvector('english', c.name || ' ' || a.name || ' ' || a.asset_type || ' ' || coalesce(a.hostname, '')),
               websearch_to_tsquery('english', $1)
             ) * 2.0
             + word_similarity($1, c.name || ' ' || a.name || ' ' || coalesce(a.hostname, ''))
             + (
               SELECT COALESCE(AVG(word_similarity(t, c.name || ' ' || a.name || ' ' || coalesce(a.hostname, ''))), 0)
               FROM unnest($3::text[]) AS t
             )
           ) AS score
         FROM docs_assets.assets a
         INNER JOIN app.companies c ON c.id = a.company_id
         WHERE a.is_archived = FALSE
           AND c.is_archived = FALSE
           AND ($2::uuid IS NULL OR c.id = $2::uuid)
           AND (
             to_tsvector('english', c.name || ' ' || a.name || ' ' || a.asset_type || ' ' || coalesce(a.hostname, '')) @@ websearch_to_tsquery('english', $1)
             OR word_similarity($1, c.name || ' ' || a.name || ' ' || coalesce(a.hostname, '')) > 0.25
             OR EXISTS (
               SELECT 1 FROM unnest($3::text[]) AS t
               WHERE word_similarity(t, c.name || ' ' || a.name || ' ' || coalesce(a.hostname, '')) > 0.45
             )
           )
         ORDER BY score DESC
         LIMIT 15`,
        [q, companyId, tokens.length ? tokens : [q]]
      ),
      queryAi<{
        id: string;
        title: string;
        username_hint: string | null;
        company_id: string;
        company_name: string;
        company_slug: string;
        score: number;
      }>(
        `SELECT
           v.id,
           v.title,
           v.username_hint,
           c.id AS company_id,
           c.name AS company_name,
           c.slug AS company_slug,
           (
             ts_rank_cd(
               to_tsvector('english', c.name || ' ' || v.title || ' ' || coalesce(v.username_hint, '')),
               websearch_to_tsquery('english', $1)
             ) * 2.0
             + word_similarity($1, c.name || ' ' || v.title || ' ' || coalesce(v.username_hint, ''))
             + (
               SELECT COALESCE(AVG(word_similarity(t, c.name || ' ' || v.title || ' ' || coalesce(v.username_hint, ''))), 0)
               FROM unnest($3::text[]) AS t
             )
           ) AS score
         FROM vault.ai_company_metadata v
         INNER JOIN app.companies c ON c.id = v.company_id
         WHERE c.is_archived = FALSE
           AND ($2::uuid IS NULL OR c.id = $2::uuid)
           AND (
             to_tsvector('english', c.name || ' ' || v.title || ' ' || coalesce(v.username_hint, '')) @@ websearch_to_tsquery('english', $1)
             OR word_similarity($1, c.name || ' ' || v.title || ' ' || coalesce(v.username_hint, '')) > 0.25
             OR EXISTS (
               SELECT 1 FROM unnest($3::text[]) AS t
               WHERE word_similarity(t, c.name || ' ' || v.title || ' ' || coalesce(v.username_hint, '')) > 0.45
             )
           )
         ORDER BY score DESC
         LIMIT 15`,
        [q, companyId, tokens.length ? tokens : [q]]
      ),
    ]);

    const results: SearchResultItem[] = [
      ...companiesRes.rows.map((r) => ({
        type: "company" as const,
        id: r.id,
        title: r.name,
        subtitle: r.notes ? r.notes.slice(0, 120) : "Company Workspace",
        companyId: r.id,
        companyName: r.name,
        companySlug: r.slug,
        score: Number(r.score),
      })),
      ...docsRes.rows.map((r) => ({
        type: "doc" as const,
        id: r.id,
        title: r.title,
        subtitle: `${r.company_name} • Doc (${r.folder_path})`,
        companyId: r.company_id,
        companyName: r.company_name,
        companySlug: r.company_slug,
        score: Number(r.score),
      })),
      ...assetsRes.rows.map((r) => ({
        type: "asset" as const,
        id: r.id,
        title: r.name,
        subtitle: `${r.company_name} • ${r.asset_type}${r.hostname ? ` (${r.hostname})` : ""}`,
        companyId: r.company_id,
        companyName: r.company_name,
        companySlug: r.company_slug,
        score: Number(r.score),
      })),
      ...vaultRes.rows.map((r) => ({
        type: "vault" as const,
        id: r.id,
        title: r.title,
        subtitle: `${r.company_name} • Company Vault${r.username_hint ? ` (${r.username_hint})` : ""}`,
        companyId: r.company_id,
        companyName: r.company_name,
        companySlug: r.company_slug,
        score: Number(r.score),
      })),
    ].sort((a, b) => b.score - a.score);

    return NextResponse.json({ results: results.slice(0, 30) });
  } catch (err) {
    return authErrorResponse(err);
  }
}
