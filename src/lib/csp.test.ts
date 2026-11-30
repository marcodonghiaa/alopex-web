import { describe, expect, it } from "vitest";
import { connectSrc, contentSecurityPolicy } from "./csp";

describe("connectSrc", () => {
  it.each([
    [
      "https://abcdefghijklmnopqrst.supabase.co",
      "'self' https://abcdefghijklmnopqrst.supabase.co wss://abcdefghijklmnopqrst.supabase.co",
    ],
    [
      "https://supabase.example.org",
      "'self' https://supabase.example.org wss://supabase.example.org",
    ],
    [
      "https://db.example.org:8443/",
      "'self' https://db.example.org:8443 wss://db.example.org:8443",
    ],
    ["http://127.0.0.1:54321", "'self' http://127.0.0.1:54321 ws://127.0.0.1:54321"],
    [
      "http://supabase.lan:8000/some/path?x=1",
      "'self' http://supabase.lan:8000 ws://supabase.lan:8000",
    ],
  ])("allows the dashboard's own Supabase %s over http(s) and realtime ws(s)", (url, expected) => {
    expect(connectSrc(url)).toBe(`${expected} https://api.frankfurter.dev`);
  });

  it.each([
    undefined,
    "",
    "not a url",
    "ftp://files.example.org",
    "javascript:alert(1)",
    "https://a.example.org; script-src *",
  ])("falls back to 'self' only for a missing or unusable URL (%s)", (url) => {
    expect(connectSrc(url)).toBe("'self' https://api.frankfurter.dev");
  });

  it("reaches one public exchange-rate host besides the backend, so old wallet moves can be priced", () => {
    expect(connectSrc("https://own.supabase.co").split(" ")).toEqual([
      "'self'",
      "https://own.supabase.co",
      "wss://own.supabase.co",
      "https://api.frankfurter.dev",
    ]);
  });

  it("never allows every Supabase project, only the configured one", () => {
    expect(connectSrc("https://own.supabase.co")).not.toContain("*");
  });
});

describe("contentSecurityPolicy", () => {
  it("puts the configured backend into connect-src and keeps the rest of the policy", () => {
    const csp = contentSecurityPolicy("http://127.0.0.1:54321", "n0nce");
    expect(csp).toContain(
      "connect-src 'self' http://127.0.0.1:54321 ws://127.0.0.1:54321 https://api.frankfurter.dev;",
    );
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });

  // H356: no form-action, and default-src doesn't cover it, so an injected form could post
  // anywhere. Sign-in, bank links and Supabase redirects are navigations, not form posts.
  it("lets forms submit only to the dashboard itself", () => {
    const csp = contentSecurityPolicy("https://own.supabase.co", "n0nce");
    const directives = csp.split(/;\s*/);
    expect(directives).toContain("form-action 'self'");
    expect(directives.filter((d) => d.startsWith("form-action"))).toHaveLength(1);
  });

  // WEB-3: 'unsafe-inline' let any injected <script> run and read the session in localStorage.
  // fails_when=inline script runs without this response's nonce
  it("runs only the app's own scripts and inline scripts carrying this response's nonce", () => {
    const directives = contentSecurityPolicy("https://own.supabase.co", "abc123==").split(/;\s*/);
    expect(directives).toContain("script-src 'self' 'nonce-abc123=='");
    expect(contentSecurityPolicy("https://own.supabase.co", "x")).not.toMatch(
      /script-src[^;]*unsafe-inline/,
    );
  });

  // WEB-3: img-src https: was an easy way out for an injected script; fonts come from
  // @fontsource. fails_when=img-src allows any https host, or Google Fonts comes back
  it("loads images only from itself, data: URIs and Enable Banking's bank logos, fonts only from the bundle", () => {
    const csp = contentSecurityPolicy("https://own.supabase.co", "n");
    const directives = csp.split(/;\s*/);
    expect(directives).toContain("img-src 'self' data: https://enablebanking.com");
    expect(directives).toContain("font-src 'self' data:");
    expect(csp).not.toMatch(/googleapis|gstatic/);
  });
});
