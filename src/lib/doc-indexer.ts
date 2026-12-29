import { getDbAppPool } from "./db-app";
import { generateEmbedding } from "./ollama";

const CHUNK_SIZE = 900;
const CHUNK_OVERLAP = 150;

export function chunkText(title: string, contentMd: string): string[] {
  const full = `${title.trim()}\n\n${contentMd.trim()}`.trim();
  if (!full) return [];
  if (full.length <= CHUNK_SIZE) return [full];

  const chunks: string[] = [];
  let start = 0;

  while (start < full.length) {
    const end = Math.min(full.length, start + CHUNK_SIZE);
    const slice = full.slice(start, end).trim();
    if (slice) {
      chunks.push(slice);
    }
    if (end >= full.length) break;
    start = end - CHUNK_OVERLAP;
  }

  return chunks;
}

/**
 * Re-chunks and embeds a document into `docs_assets.doc_chunks` using `dbApp`.
 * When `isArchived` is true, removes its chunks so archived docs are excluded from RAG.
 */
export async function syncDocEmbeddings(params: {
  docId: string;
  companyId: string;
  title: string;
  contentMd: string;
  isArchived?: boolean;
}): Promise<{ indexedChunks: number; skipped?: boolean; error?: string }> {
  const pool = getDbAppPool();

  if (params.isArchived) {
    await pool.query("DELETE FROM docs_assets.doc_chunks WHERE doc_id = $1", [
      params.docId,
    ]);
    return { indexedChunks: 0 };
  }

  const chunks = chunkText(params.title, params.contentMd);
  if (chunks.length === 0) {
    await pool.query("DELETE FROM docs_assets.doc_chunks WHERE doc_id = $1", [
      params.docId,
    ]);
    return { indexedChunks: 0 };
  }

  try {
    const vectors: number[][] = [];
    for (const chunk of chunks) {
      vectors.push(await generateEmbedding(chunk));
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM docs_assets.doc_chunks WHERE doc_id = $1", [
        params.docId,
      ]);

      for (let i = 0; i < chunks.length; i++) {
        const vecLiteral = `[${vectors[i].join(",")}]`;
        const tokenApprox = Math.ceil(chunks[i].length / 4);
        await client.query(
          `INSERT INTO docs_assets.doc_chunks
             (company_id, doc_id, chunk_index, content, embedding, token_count)
           VALUES ($1, $2, $3, $4, $5::vector, $6)`,
          [
            params.companyId,
            params.docId,
            i,
            chunks[i],
            vecLiteral,
            tokenApprox,
          ]
        );
      }

      await client.query("COMMIT");
      return { indexedChunks: chunks.length };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[notepass] Doc embedding skipped for ${params.docId}:`, msg);
    return { indexedChunks: 0, skipped: true, error: msg };
  }
}
