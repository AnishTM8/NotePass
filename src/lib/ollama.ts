function getOllamaBaseUrl(): string {
  return (
    process.env.OLLAMA_BASE_URL || "http://host.docker.internal:11434"
  ).replace(/\/+$/, "");
}

/**
 * Generates a 768-dimension embedding via native Ollama `nomic-embed-text`.
 * Pure HTTP client with zero DB or crypto imports.
 */
export async function generateEmbedding(text: string): Promise<number[]> {
  const baseUrl = getOllamaBaseUrl();
  const input = text.trim();
  if (!input) {
    throw new Error("Cannot embed empty text");
  }

  // Try modern /api/embed first, fallback to /api/embeddings if needed
  const res = await fetch(`${baseUrl}/api/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "nomic-embed-text",
      input,
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (res.ok) {
    const data = (await res.json()) as { embeddings?: number[][] };
    const vec = data.embeddings?.[0];
    if (Array.isArray(vec) && vec.length === 768) {
      return vec;
    }
  }

  const legacyRes = await fetch(`${baseUrl}/api/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "nomic-embed-text",
      prompt: input,
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!legacyRes.ok) {
    throw new Error(
      `Ollama embedding failed (${legacyRes.status}): ${await legacyRes.text()}`
    );
  }

  const legacyData = (await legacyRes.json()) as { embedding?: number[] };
  if (
    !Array.isArray(legacyData.embedding) ||
    legacyData.embedding.length !== 768
  ) {
    throw new Error("Ollama did not return a valid 768-dim embedding");
  }

  return legacyData.embedding;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * Generates an answer using native Ollama `qwen3.5:4b`.
 */
export async function generateChatCompletion(
  messages: ChatMessage[]
): Promise<string> {
  const baseUrl = getOllamaBaseUrl();

  const res = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "qwen3.5:4b",
      messages,
      stream: false,
      think: false,
      options: {
        temperature: 0.2,
      },
    }),
    signal: AbortSignal.timeout(120_000),
  });

  if (!res.ok) {
    throw new Error(
      `Ollama chat failed (${res.status}): ${await res.text()}`
    );
  }

  const data = (await res.json()) as {
    message?: { content?: string };
    response?: string;
  };
  return (data.message?.content ?? data.response ?? "").trim();
}
