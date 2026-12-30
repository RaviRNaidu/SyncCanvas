import type { ErrorRequestHandler } from "express";
import { z } from "zod";

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 502 | 503,
    message: string,
    readonly fields?: unknown,
  ) {
    super(message);
  }
}

export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const { fieldErrors, formErrors } = z.flattenError(result.error);
  throw new HttpError(400, formErrors[0] ?? "Check the highlighted fields and try again.", fieldErrors);
}

export const parseId = (id: unknown) => parseInput(z.uuid("Invalid resource ID."), id);
export const parseShareToken = (value: unknown) => parseInput(z.string().min(1).max(256).optional(), value);
export const forbidden = () => new HttpError(403, "You do not have permission for this action.");

export const handleError: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) return next(error);
  if (error instanceof HttpError) {
    response.status(error.status).json({ error: { message: error.message, fields: error.fields } });
    return;
  }
  if (error?.type === "entity.parse.failed" || error?.type === "entity.too.large") {
    response.status(400).json({ error: { message: "Send a valid JSON request within the size limit." } });
    return;
  }
  console.error("SyncCanvas API request failed.");
  response.status(500).json({ error: { message: "Unable to complete this request." } });
};
