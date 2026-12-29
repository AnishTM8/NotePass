import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { queryAi } from "@/lib/db-ai";
import { generateChatCompletion, generateEmbedding } from "@/lib/ollama";

export const dynamic = "force-dynamic";

const askSchema = z.object({
  question: z.string().min(2).max(2000),
  companyId: z.string().uuid().optional().nullable(),
});

interface Citation {
  type: "doc" | "asset" | "vault_metadata";
  id: string;
  title: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  snippet?: string;
}

export async function POST(req: NextRequest) {
  try {
    // Active user check (never exposes secrets)
    await requireAuth(req.headers);
    const body = askSchema.parse(await req.json());
    const question = body.question.trim();
    const companyId = body.companyId ?? null;

    // 1. Embed question with nomic-embed-text and retrieve from dbAi ONLY
    let docChunks: Array<{
      doc_id: string;
      title: string;
      content: string;
      company_id: string;
      company_name: string;
      company_slug: string;
      similarity: number;
    }> = [];

    try {
      const vec = await generateEmbedding(question);
      const vecLiteral = `[${vec.join(",")}]`;
      const chunkRes = await queryAi<{
        doc_id: string;
        title: string;
        content: string;
        company_id: string;
        company_name: string;
        company_slug: string;
        similarity: number;
      }>(
        `SELECT
           dc.doc_id,
           d.title,
           dc.content,
           c.id AS company_id,
           c.name AS company_name,
           c.slug AS company_slug,
           1 - (dc.embedding <=> $1::vector) AS similarity
         FROM docs_assets.doc_chunks dc
         INNER JOIN docs_assets.docs d ON d.id = dc.doc_id
         INNER JOIN app.companies c ON c.id = dc.company_id
         WHERE d.is_archived = FALSE
           AND c.is_archived = FALSE
           AND ($2::uuid IS NULL OR c.id = $2::uuid)
         ORDER BY dc.embedding <=> $1::vector ASC
         LIMIT 6`,
        [vecLiteral, companyId]
      );
      docChunks = chunkRes.rows;
    } catch (embedErr) {
      console.warn("[notepass] Vector retrieval fallback to keyword:", embedErr);
    }

    // 2. Also pull keyword-matched docs, assets, and SAFE company vault metadata via dbAi
    const [kwDocsRes, assetsRes, vaultMetaRes] = await Promise.all([
      queryAi<{
        id: string;
        title: string;
        content_md: string;
        company_id: string;
        company_name: string;
        company_slug: string;
      }>(
        `SELECT d.id, d.title, left(d.content_md, 600) AS content_md, c.id AS company_id, c.name AS company_name, c.slug AS company_slug
         FROM docs_assets.docs d
         INNER JOIN app.companies c ON c.id = d.company_id
         WHERE d.is_archived = FALSE
           AND c.is_archived = FALSE
           AND ($2::uuid IS NULL OR c.id = $2::uuid)
           AND (
             (setweight(to_tsvector('english', c.name), 'A') || d.search_vector) @@ websearch_to_tsquery('english', $1)
             OR word_similarity($1, c.name || ' ' || d.title) > 0.25
           )
         LIMIT 4`,
        [question, companyId]
      ),
      queryAi<{
        id: string;
        name: string;
        asset_type: string;
        hostname: string | null;
        ip_address: string | null;
        location: string | null;
        company_id: string;
        company_name: string;
        company_slug: string;
      }>(
        `SELECT a.id, a.name, a.asset_type, a.hostname, a.ip_address::text, a.location, c.id AS company_id, c.name AS company_name, c.slug AS company_slug
         FROM docs_assets.assets a
         INNER JOIN app.companies c ON c.id = a.company_id
         WHERE a.is_archived = FALSE
           AND c.is_archived = FALSE
           AND ($2::uuid IS NULL OR c.id = $2::uuid)
           AND (
             to_tsvector('english', c.name || ' ' || a.name || ' ' || a.asset_type || ' ' || coalesce(a.hostname, '')) @@ websearch_to_tsquery('english', $1)
             OR word_similarity($1, c.name || ' ' || a.name || ' ' || coalesce(a.hostname, '')) > 0.25
           )
         LIMIT 5`,
        [question, companyId]
      ),
      queryAi<{
        id: string;
        title: string;
        username_hint: string | null;
        url: string | null;
        company_id: string;
        company_name: string;
        company_slug: string;
      }>(
        `SELECT v.id, v.title, v.username_hint, v.url, c.id AS company_id, c.name AS company_name, c.slug AS company_slug
         FROM vault.ai_company_metadata v
         INNER JOIN app.companies c ON c.id = v.company_id
         WHERE c.is_archived = FALSE
           AND ($2::uuid IS NULL OR c.id = $2::uuid)
           AND (
             to_tsvector('english', c.name || ' ' || v.title || ' ' || coalesce(v.username_hint, '')) @@ websearch_to_tsquery('english', $1)
             OR word_similarity($1, c.name || ' ' || v.title || ' ' || coalesce(v.username_hint, '')) > 0.25
           )
         LIMIT 5`,
        [question, companyId]
      ),
    ]);

    const citations: Citation[] = [];
    const seen = new Set<string>();
    const contextBlocks: string[] = [];

    for (const chunk of docChunks) {
      contextBlocks.push(
        `[DOC | ${chunk.company_name} | ${chunk.title}]\n${chunk.content}`
      );
      if (!seen.has(`doc:${chunk.doc_id}`)) {
        seen.add(`doc:${chunk.doc_id}`);
        citations.push({
          type: "doc",
          id: chunk.doc_id,
          title: chunk.title,
          companyId: chunk.company_id,
          companyName: chunk.company_name,
          companySlug: chunk.company_slug,
          snippet: chunk.content.slice(0, 180),
        });
      }
    }

    for (const doc of kwDocsRes.rows) {
      if (!seen.has(`doc:${doc.id}`)) {
        seen.add(`doc:${doc.id}`);
        contextBlocks.push(
          `[DOC | ${doc.company_name} | ${doc.title}]\n${doc.content_md}`
        );
        citations.push({
          type: "doc",
          id: doc.id,
          title: doc.title,
          companyId: doc.company_id,
          companyName: doc.company_name,
          companySlug: doc.company_slug,
          snippet: doc.content_md.slice(0, 180),
        });
      }
    }

    for (const asset of assetsRes.rows) {
      contextBlocks.push(
        `[ASSET | ${asset.company_name} | ${asset.name}] Type: ${asset.asset_type}, Hostname: ${asset.hostname ?? "N/A"}, IP: ${asset.ip_address ?? "N/A"}, Location: ${asset.location ?? "N/A"}`
      );
      citations.push({
        type: "asset",
        id: asset.id,
        title: asset.name,
        companyId: asset.company_id,
        companyName: asset.company_name,
        companySlug: asset.company_slug,
        snippet: `${asset.asset_type}${asset.ip_address ? ` • ${asset.ip_address}` : ""}`,
      });
    }

    for (const vm of vaultMetaRes.rows) {
      contextBlocks.push(
        `[COMPANY VAULT METADATA (NO SECRET) | ${vm.company_name} | ${vm.title}] Username hint: ${vm.username_hint ?? "N/A"}, URL: ${vm.url ?? "N/A"}`
      );
      citations.push({
        type: "vault_metadata",
        id: vm.id,
        title: vm.title,
        companyId: vm.company_id,
        companyName: vm.company_name,
        companySlug: vm.company_slug,
        snippet: vm.username_hint ? `User: ${vm.username_hint}` : "Company Vault Entry",
      });
    }

    let answer: string;
    if (contextBlocks.length === 0) {
      answer =
        "No matching documentation, assets, or company vault metadata were found for your question.";
    } else {
      answer = await generateChatCompletion([
        {
          role: "system",
          content:
            "You are Notepass AI, an internal IT documentation assistant. Answer ONLY using the provided context. NEVER invent passwords or secrets—you only have metadata hints and documentation. If a credential is needed, direct the technician to open the Company Vault entry in the workspace.",
        },
        {
          role: "user",
          content: `Context:\n${contextBlocks.join("\n\n---\n\n")}\n\nQuestion: ${question}`,
        },
      ]);
    }

    const companyMap = new Map<
      string,
      { id: string; name: string; slug: string }
    >();
    for (const c of citations) {
      if (!companyMap.has(c.companyId)) {
        companyMap.set(c.companyId, {
          id: c.companyId,
          name: c.companyName,
          slug: c.companySlug,
        });
      }
    }

    return NextResponse.json({
      answer,
      citations,
      companies: Array.from(companyMap.values()),
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid question", details: err.issues },
        { status: 400 }
      );
    }
    return authErrorResponse(err);
  }
}
