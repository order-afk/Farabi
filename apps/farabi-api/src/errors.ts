import { ZodError } from "zod";
import type { ApiErrorEnvelope } from "@farabi/shared";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function formatErrorEnvelope(
  code: string,
  message: string,
  details?: Record<string, unknown>,
): ApiErrorEnvelope {
  return {
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
}

export function zodErrorToAppError(err: ZodError): AppError {
  const firstMessage =
    err.issues[0]?.message ?? "Gönderilen veriler doğrulama kurallarına uymuyor.";
  const fieldErrors: Record<string, string[]> = {};

  for (const issue of err.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_root";
    const list = fieldErrors[key] ?? [];
    list.push(issue.message);
    fieldErrors[key] = list;
  }

  return new AppError(400, "VALIDATION_ERROR", firstMessage, {
    fields: fieldErrors,
  });
}
