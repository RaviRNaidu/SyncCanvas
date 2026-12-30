import { z } from "zod";
import { HttpError } from "../http.js";

export type Message = { role: "system" | "user"; content: string };
type CompletionRequest = { action: string; messages: Message[]; schema: Record<string, unknown> };
export type Complete = (request: CompletionRequest) => Promise<string>;
const responseSchema = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1) });
class InvalidCompletion extends Error {}

export const groqComplete: Complete = async ({ action, messages, schema }) => {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key) throw new HttpError(503, "Groq is not configured. Enable AI dry-run to use local fixtures.");
  let response: Response;
  try {
    response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      redirect: "error", signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        model: process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b", messages, max_completion_tokens: 8192,
        response_format: { type: "json_schema", json_schema: { name: action.replaceAll("-", "_"), strict: false, schema } },
      }),
    });
  } catch {
    throw new HttpError(502, "The AI provider did not respond.");
  }
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = z.object({ error: z.object({ code: z.string().optional() }) }).safeParse(json);
    const knownCodes = new Set(["json_validate_failed", "rate_limit_exceeded", "invalid_request_error", "model_not_found"]);
    const code = error.success && error.data.error.code && knownCodes.has(error.data.error.code) ? error.data.error.code : "other";
    console.error(JSON.stringify({ event: "groq_request_failed", status: response.status, code }));
    if (error.success && error.data.error.code === "json_validate_failed") throw new InvalidCompletion("Provider could not produce valid structured JSON.");
    throw new HttpError(502, "The AI provider could not complete this request.");
  }
  const parsed = responseSchema.safeParse(json);
  if (!parsed.success) throw new InvalidCompletion("Expected a JSON response message.");
  return parsed.data.choices[0]!.message.content;
};

export async function generateValidated<T>(options: {
  action: string; schema: z.ZodType<T>; messages: Message[]; complete: Complete; check?: (output: T) => void;
}): Promise<T> {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(options.schema, { target: "draft-7" });
  let feedback: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    let text: string;
    try {
      text = await options.complete({
        action: options.action, schema,
        messages: feedback ? [...options.messages, {
          role: "user", content: "Correct the previous validation failure and return only matching JSON. " + feedback,
        }] : options.messages,
      });
    } catch (error) {
      if (!(error instanceof InvalidCompletion)) throw error;
      feedback = error.message;
      continue;
    }
    let value: unknown;
    try { value = JSON.parse(text); }
    catch { feedback = "Response is not valid JSON."; continue; }
    const parsed = options.schema.safeParse(value);
    if (!parsed.success) {
      feedback = parsed.error.issues.slice(0, 8).map((issue) => issue.path.join(".") + " " + issue.code).join("; ");
      continue;
    }
    try {
      options.check?.(parsed.data);
      return parsed.data;
    } catch (error) {
      feedback = error instanceof Error ? error.message : "Response contains invalid graph references.";
    }
  }
  throw new HttpError(502, "The AI response did not match the required format after a retry.");
}
