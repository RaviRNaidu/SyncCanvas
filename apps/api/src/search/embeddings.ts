import { z } from "zod";
import { HttpError } from "../http.js";

export const EMBEDDING_SIZE = 768;
export type Embedder = (texts: string[], task: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY") => Promise<number[][]>;
const responseSchema = z.object({ embeddings: z.array(z.object({ values: z.array(z.number()) })) });
const model = "models/gemini-embedding-001";

export function normalizeEmbedding(vector: number[]) {
  if (vector.length !== EMBEDDING_SIZE || !vector.every(Number.isFinite)) throw new Error("Invalid embedding");
  // Scaling first prevents overflow or underflow in the sum of squares.
  const scale = Math.max(...vector.map(Math.abs));
  if (scale === 0) throw new Error("Zero-norm embedding");
  const scaled = vector.map((value) => value / scale);
  const norm = Math.hypot(...scaled);
  return scaled.map((value) => value / norm);
}

export const vectorLiteral = (vector: number[]) => "[" + normalizeEmbedding(vector).join(",") + "]";

export function configuredEmbeddings(): Embedder | undefined {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (process.env.EMBEDDINGS_DISABLED !== "false" || !key) return undefined;
  return async (texts, task) => {
    try {
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/" + model + ":batchEmbedContents", {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        redirect: "error", signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ requests: texts.map((text) => ({
          model, content: { parts: [{ text }] }, taskType: task, outputDimensionality: EMBEDDING_SIZE,
        })) }),
      });
      if (!response.ok) throw new Error("Embedding request failed");
      const { embeddings } = responseSchema.parse(await response.json());
      if (embeddings.length !== texts.length) throw new Error("Embedding count mismatch");
      return embeddings.map(({ values }) => values);
    } catch {
      throw new HttpError(502, "Semantic embeddings are temporarily unavailable.");
    }
  };
}
