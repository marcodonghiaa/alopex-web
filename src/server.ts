import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { contentSecurityPolicy } from "./lib/csp";
import { errorResponse } from "./lib/error-page";

type ServerEntry = {
  fetch: (request: Request, opts: { context: { nonce: string } }) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return errorResponse();
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// Self-hosted deployments commonly run this behind no reverse proxy at all,
// so these can't be left to an Nginx/Caddy layer that may not exist.
function withSecurityHeaders(response: Response, nonce: string): Response {
  const headers = new Headers(response.headers);
  headers.set(
    "Content-Security-Policy",
    contentSecurityPolicy(import.meta.env["VITE_SUPABASE_URL"], nonce),
  );
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  // This host only: includeSubDomains would pin every subdomain of a self-hoster's domain (a NAS
  // or router page on plain http) to HTTPS for a year. Browsers ignore it over plain http.
  headers.set("Strict-Transport-Security", "max-age=31536000");
  // No device API is used, and nothing the app opens needs a handle back to it.
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request) {
    // 128 random bits per response; TanStack Start reads it back in router.tsx for its scripts.
    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, { context: { nonce } });
      return withSecurityHeaders(await normalizeCatastrophicSsrResponse(response), nonce);
    } catch (error) {
      console.error(error);
      return withSecurityHeaders(errorResponse(), nonce);
    }
  },
};
