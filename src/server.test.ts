// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const entryFetch = vi.hoisted(() =>
  vi.fn<(request: Request, opts?: unknown) => Promise<Response>>(),
);
vi.mock("@tanstack/react-start/server-entry", () => ({ default: { fetch: entryFetch } }));

import server from "./server";

const HEADERS = [
  "Content-Security-Policy",
  "X-Frame-Options",
  "X-Content-Type-Options",
  "Referrer-Policy",
  "Strict-Transport-Security",
  "Permissions-Policy",
  "Cross-Origin-Opener-Policy",
];

const get = () => server.fetch(new Request("https://dash.example/"));

describe("server security headers", () => {
  afterEach(() => vi.restoreAllMocks());

  it("sets every header on a normal page", async () => {
    entryFetch.mockResolvedValue(new Response("ok", { status: 200 }));
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
    for (const h of HEADERS) expect(res.headers.get(h)).toBeTruthy();
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(res.headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
    // WEB-4: no camera, microphone, location or payment API for this page or anything it embeds,
    // and no window it opens keeps a handle on it. fails_when=either header goes missing or widens
    expect(res.headers.get("Permissions-Policy")).toBe(
      "camera=(), microphone=(), geolocation=(), payment=()",
    );
    expect(res.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
  });

  // WEB-3: the CSP nonce must be fresh per response and the one TanStack Start puts on its inline
  // scripts. fails_when=the header and the render get different nonces, or a nonce is reused
  it("hands the render the same fresh nonce the CSP header allows", async () => {
    entryFetch.mockImplementation(async () => new Response("ok", { status: 200 }));
    const nonces = [];
    for (let i = 0; i < 2; i++) {
      const res = await get();
      const opts = entryFetch.mock.calls.at(-1)?.[1] as { context: { nonce: string } };
      expect(opts.context.nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
      expect(res.headers.get("Content-Security-Policy")).toContain(
        `script-src 'self' 'nonce-${opts.context.nonce}'`,
      );
      nonces.push(opts.context.nonce);
    }
    expect(nonces[0]).not.toBe(nonces[1]);
  });

  it("sets them on the error page when the handler throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    entryFetch.mockRejectedValue(new Error("boom"));
    const res = await get();
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toContain("This page didn't load");
    for (const h of HEADERS) expect(res.headers.get(h)).toBeTruthy();
  });

  it("replaces h3's swallowed-error JSON with the error page, headers included", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    entryFetch.mockResolvedValue(
      new Response(JSON.stringify({ unhandled: true, message: "HTTPError" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      }),
    );
    const res = await get();
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toContain("This page didn't load");
    for (const h of HEADERS) expect(res.headers.get(h)).toBeTruthy();
  });
});
