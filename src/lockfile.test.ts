import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// WEB-7: bun.lock fetched @supabase/* (the auth library included) from Lovable's private npm
// mirror, so every self-host install depended on a third party seeing and serving it.
// fails_when=any package resolves from a tarball URL instead of the default registry ("")
describe("bun.lock", () => {
  const lock = readFileSync(join(import.meta.dirname, "../bun.lock"), "utf8");

  it("resolves every package from the public npm registry", () => {
    expect(lock.match(/\["[^"]+", "https?:\/\/[^"]*"/g) ?? []).toEqual([]);
  });
});
