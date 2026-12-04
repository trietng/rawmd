import { getRuntimeKind, type RuntimeKind } from "@/platform/runtime";
import {
  base64ToUint8Array,
  uint8ArrayToBase64,
} from "./offline/offline-provider";

export interface HttpRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: Uint8Array | string;
  timeoutMs?: number;
}

export interface HttpResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: Uint8Array;
}

export class HttpTransportError extends Error {
  readonly corsLikely: boolean;

  constructor(message: string, corsLikely = false) {
    super(message);
    this.name = "HttpTransportError";
    this.corsLikely = corsLikely;
  }
}

export interface HttpTransport {
  send(req: HttpRequest): Promise<HttpResponse>;
}

const textEncoder = new TextEncoder();

function bodyToBytes(body?: Uint8Array | string): Uint8Array | undefined {
  if (body === undefined) return undefined;
  if (typeof body === "string") return textEncoder.encode(body);
  return body;
}

export class BrowserFetchTransport implements HttpTransport {
  async send(req: HttpRequest): Promise<HttpResponse> {
    const controller = req.timeoutMs ? new AbortController() : null;
    const timer =
      controller && req.timeoutMs
        ? setTimeout(() => controller.abort(), req.timeoutMs)
        : null;

    try {
      const bodyBytes = bodyToBytes(req.body);
      let fetchBody: BodyInit | undefined;
      if (bodyBytes) {
        const copy = new Uint8Array(bodyBytes.byteLength);
        copy.set(bodyBytes);
        fetchBody = copy;
      }

      const resp = await fetch(req.url, {
        method: req.method,
        headers: req.headers,
        body: fetchBody,
        mode: "cors",
        signal: controller?.signal,
      });

      const headers: Record<string, string> = {};
      resp.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });

      const arrayBuf = await resp.arrayBuffer();
      return {
        status: resp.status,
        statusText: resp.statusText,
        headers,
        body: new Uint8Array(arrayBuf),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // In browsers, CORS blocks throw an opaque TypeError ("Failed to fetch" / "Load failed" / "NetworkError").
      const corsLikely =
        err instanceof TypeError ||
        /failed to fetch|load failed|networkerror|cors/i.test(msg);
      throw new HttpTransportError(
        corsLikely
          ? `Network or CORS error reaching ${req.url}. Check that the server sends Access-Control-Allow-Origin headers (or use the rawmd Desktop app).`
          : msg,
        corsLikely
      );
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }
}

export class WailsHttpTransport implements HttpTransport {
  async send(req: HttpRequest): Promise<HttpResponse> {
    const httpBridge = await import("../../../bindings/rawmd/internal/httpbridge/service");
    const bodyBytes = bodyToBytes(req.body);
    try {
      const resp = await httpBridge.Send({
        method: req.method,
        url: req.url,
        headers: req.headers ?? {},
        bodyBase64: bodyBytes ? uint8ArrayToBase64(bodyBytes) : "",
        timeoutMs: req.timeoutMs ?? 30_000,
      });

      const headers: Record<string, string> = {};
      if (resp.headers) {
        for (const [k, v] of Object.entries(resp.headers)) {
          if (v !== undefined) {
            headers[k.toLowerCase()] = v;
          }
        }
      }

      return {
        status: resp.status,
        statusText: resp.statusText,
        headers,
        body: resp.bodyBase64 ? base64ToUint8Array(resp.bodyBase64) : new Uint8Array(0),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new HttpTransportError(msg, false);
    }
  }
}

export function getDefaultHttpTransport(
  runtime: RuntimeKind = getRuntimeKind()
): HttpTransport {
  return runtime === "desktop"
    ? new WailsHttpTransport()
    : new BrowserFetchTransport();
}

/**
 * Adapts any HttpTransport into a standard Fetch-compatible function so `aws4fetch`
 * can sign and execute requests seamlessly over browser fetch, Wails Go HTTP, or test mocks.
 */
export function createFetchForTransport(transport: HttpTransport): typeof fetch {
  return (async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    const method =
      init?.method ?? (input instanceof Request ? input.method : "GET");

    const headers: Record<string, string> = {};
    const rawHeaders =
      init?.headers ?? (input instanceof Request ? input.headers : undefined);
    if (rawHeaders) {
      new Headers(rawHeaders).forEach((value, key) => {
        headers[key] = value;
      });
    }

    let body: Uint8Array | string | undefined;
    if (init?.body !== undefined && init.body !== null) {
      if (typeof init.body === "string") {
        body = init.body;
      } else if (init.body instanceof Uint8Array) {
        body = init.body;
      } else if (init.body instanceof ArrayBuffer) {
        body = new Uint8Array(init.body);
      } else if (ArrayBuffer.isView(init.body)) {
        body = new Uint8Array(
          init.body.buffer,
          init.body.byteOffset,
          init.body.byteLength
        );
      } else if (init.body instanceof Blob) {
        body = new Uint8Array(await init.body.arrayBuffer());
      }
    } else if (input instanceof Request && method !== "GET" && method !== "HEAD") {
      const buf = await input.clone().arrayBuffer();
      if (buf.byteLength > 0) {
        body = new Uint8Array(buf);
      }
    }

    const res = await transport.send({ method, url, headers, body });

    // Response constructor forbids bodies for 204 / 304 status codes.
    const noBodyStatus = res.status === 204 || res.status === 304 || res.status === 205;
    let respBody: BodyInit | null = null;
    if (!noBodyStatus) {
      const copy = new Uint8Array(res.body.byteLength);
      copy.set(res.body);
      respBody = copy;
    }

    return new Response(respBody, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  }) as typeof fetch;
}
