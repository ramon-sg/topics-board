/** @file How the panel answers: the same safe headers always, and limits to what it reads. */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { messages } from "./messages.js";

/** The codes the panel answers with. */
export const STATUS = {
  ok: 200,
  badRequest: 400,
  forbidden: 403,
  notFound: 404,
  notAllowed: 405,
  timeout: 408,
  conflict: 409,
  tooLarge: 413,
  failed: 500,
  badGateway: 502,
  unavailable: 503,
} as const;

/** Those of every answer: only the page's own files run, and no other site shows it. */
export const SAFE_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
};

/** The most a body may have: they only carry a few settings. */
const MAX_BODY = 1024;

/** How long a body may take to arrive. */
const BODY_MS = 5000;

/** A request that is answered with an error; the message is for the user. */
export class HttpError extends Error {
  readonly status: number;

  readonly headers: Record<string, string>;

  constructor(
    status: number,
    message: string,
    headers: Record<string, string> = {},
  ) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

const JSON_TYPE = "application/json; charset=utf-8";
const NOT_KEPT = { "Cache-Control": "no-store" };

/** What is sent. */
export interface Content {
  status: number;
  type: string;
  body: string | Buffer;
  headers?: Record<string, string>;
}

/**
 * Answers a request.
 * @param request - It: to `HEAD` only the headers go.
 * @param response - Its answer.
 * @param content - What is sent.
 * @example send(request, response, { status: 200, type: "text/css", body })
 */
export function send(
  request: IncomingMessage,
  response: ServerResponse,
  content: Content,
): void {
  const { status, type, body, headers } = content;
  response.writeHead(status, {
    ...SAFE_HEADERS,
    "Content-Type": type,
    "Content-Length": Buffer.byteLength(body),
    ...headers,
  });

  if (request.method === "HEAD") response.end();
  else response.end(body);
}

/**
 * Answers a request with JSON, which nobody may keep.
 * @param request - It.
 * @param response - Its answer.
 * @param data - What is sent.
 * @param status - The code.
 * @example sendJson(request, response, { ok: true })
 */
export function sendJson(
  request: IncomingMessage,
  response: ServerResponse,
  data: unknown,
  status: number = STATUS.ok,
): void {
  send(request, response, {
    status,
    type: JSON_TYPE,
    body: JSON.stringify(data),
    headers: NOT_KEPT,
  });
}

/**
 * Answers a request with an error, and ends its connection: part of it may be unread.
 * @param request - It.
 * @param response - Its answer.
 * @param error - What is wrong.
 * @example sendError(request, response, new HttpError(404, "No existe."))
 */
export function sendError(
  request: IncomingMessage,
  response: ServerResponse,
  error: HttpError,
): void {
  send(request, response, {
    status: error.status,
    type: JSON_TYPE,
    body: JSON.stringify({ error: error.message }),
    headers: {
      ...NOT_KEPT,
      Connection: "close",
      ...error.headers,
    },
  });
}

/**
 * Answers what could not even be read as a request.
 * @param socket - Its connection.
 * @example server.on("clientError", (_error, socket) => refuseRaw(socket))
 */
export function refuseRaw(socket: Duplex): void {
  if (!socket.writable) return;
  const body = JSON.stringify({ error: messages.server.badRequest });
  const headers = {
    ...SAFE_HEADERS,
    "Content-Type": JSON_TYPE,
    "Content-Length": Buffer.byteLength(body),
    ...NOT_KEPT,
    Connection: "close",
  };

  const lines = Object.entries(headers).map(
    ([name, value]) => `${name}: ${value}\r\n`,
  );

  socket.end(`HTTP/1.1 400 Bad Request\r\n${lines.join("")}\r\n${body}`);
}

/**
 * Reads the whole body of a request.
 * @param request - It.
 * @returns It.
 * @throws HttpError if it is too large or too slow.
 */
async function readBody(request: IncomingMessage): Promise<string> {
  const { tooLarge, slowBody } = messages.server;
  if (Number(request.headers["content-length"] ?? 0) > MAX_BODY) {
    throw new HttpError(STATUS.tooLarge, tooLarge);
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(
      () => reject(new HttpError(STATUS.timeout, slowBody)),
      BODY_MS,
    );

    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_BODY) {
        chunks.push(chunk);

        return;
      }

      clearTimeout(timer);
      chunks.length = 0;
      reject(new HttpError(STATUS.tooLarge, tooLarge));
    });

    request.on("end", () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString("utf8"));
    });

    request.on("error", () => {
      clearTimeout(timer);
      reject(new HttpError(STATUS.badRequest, messages.server.badRequest));
    });
  });
}

/**
 * Reads the JSON a request carries.
 * @param request - It.
 * @returns It, parsed; undefined if the body is empty.
 * @throws HttpError if it is too large, too slow or not JSON.
 * @example await readJson(request) // { slots: 4 }
 */
export async function readJson(request: IncomingMessage): Promise<unknown> {
  const body = await readBody(request);
  if (body.trim() === "") return undefined;

  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new HttpError(STATUS.badRequest, messages.server.badJson);
  }
}
