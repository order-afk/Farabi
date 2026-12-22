import type { FastifyRequest } from "fastify";

const CARD_TOKEN_IN_PATH_RE = /frb(?:_|%5f)card(?:_|%5f)[^/]*/gi;
const SAFE_ERROR_CODE_RE = /^[A-Z0-9_]{1,64}$/;

/** Searches carry student names and school numbers in the query string, so only the path is kept. */
function toLoggablePath(url: string): string {
  const queryStart = url.indexOf("?");
  const path = queryStart === -1 ? url : url.slice(0, queryStart);
  return path.replace(CARD_TOKEN_IN_PATH_RE, "[REDACTED]");
}

/** Finds the SQLSTATE or system error code, looking through wrappers such as DrizzleQueryError. */
function findErrorCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== "object" || current === null) {
      return undefined;
    }
    if (
      "code" in current &&
      typeof current.code === "string" &&
      SAFE_ERROR_CODE_RE.test(current.code)
    ) {
      return current.code;
    }
    current = "cause" in current ? current.cause : undefined;
  }
  return undefined;
}

/** Returns the stack frames without the leading "Name: message" text. */
function getStackFrames(err: Error): string {
  const stack = err.stack ?? "";
  const messageStart = err.message ? stack.indexOf(err.message) : -1;
  const afterMessage =
    messageStart === -1 ? stack : stack.slice(messageStart + err.message.length);
  return afterMessage
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .map((line) => line.trim())
    .join("\n");
}

/**
 * KVKK-safe log serializers. Error messages are dropped on purpose: database errors contain the
 * statement's parameters, and library errors can quote the student data they failed on.
 */
export const LOG_SERIALIZERS = {
  req(req: FastifyRequest) {
    return {
      method: req.method,
      url: toLoggablePath(req.url),
      host: req.host,
      remoteAddress: req.ip,
      remotePort: req.socket?.remotePort,
    };
  },
  err(err: unknown) {
    return {
      type: err instanceof Error ? err.constructor.name : typeof err,
      code: findErrorCode(err),
      message: "[REDACTED]",
      stack: err instanceof Error ? getStackFrames(err) : "",
    };
  },
};
