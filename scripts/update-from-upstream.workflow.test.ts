// @vitest-environment node
// Guards the trust boundary in .github/workflows/update-from-upstream.yml: upstream's script runs
// in a read-only job, and the job that holds a write token never runs upstream code.
// No YAML dependency: the workflow is split into jobs and steps by indentation, which is enough
// for these checks.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const WORKFLOW = path.resolve(__dirname, "../.github/workflows/update-from-upstream.yml");
const src = readFileSync(WORKFLOW, "utf8");

// Comments out, so wording in a comment can't satisfy or break a check.
const strip = (text: string) =>
  text
    .split("\n")
    .map((l) => l.replace(/(^|\s)#.*$/, ""))
    .join("\n");

const jobs = () => {
  const lines = strip(src).split("\n");
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  const out: Record<string, string> = {};
  let name = "";
  for (const l of lines.slice(start + 1)) {
    if (/^\S/.test(l)) break;
    const m = /^ {2}([\w-]+):\s*$/.exec(l);
    if (m?.[1]) name = m[1];
    else if (name) out[name] = (out[name] ?? "") + l + "\n";
  }
  return out;
};

// The job's own `permissions:` map, e.g. { contents: "read" }. null when the job sets none.
const permissions = (job: string) => {
  const lines = job.split("\n");
  const i = lines.findIndex((l) => /^ {4}permissions:/.test(l));
  if (i < 0) return null;
  const inline = /^ {4}permissions:\s*(\S.*)?$/.exec(lines[i] ?? "")?.[1]?.trim();
  if (inline === "{}") return {};
  if (inline) return { all: inline };
  const perms: Record<string, string> = {};
  for (const l of lines.slice(i + 1)) {
    const m = /^ {6}([\w-]+):\s*(\S+)\s*$/.exec(l);
    if (!m?.[1] || !m[2]) break;
    perms[m[1]] = m[2];
  }
  return perms;
};

const steps = (job: string) => job.split(/\n(?= {6}- )/).slice(1);
const isWriter = (job: string) =>
  Object.values(permissions(job) ?? { all: "inherit" }).some((v) => v !== "read" && v !== "none");

describe("update-from-upstream workflow", () => {
  it("grants nothing at workflow level", () => {
    expect(strip(src)).toMatch(/^permissions:\s*\{\}\s*$/m);
  });

  it("runs upstream's script only in a job with read-only permissions and no token", () => {
    const runners = Object.entries(jobs()).filter(([, j]) => j.includes("update-from-upstream.sh"));
    expect(runners.length).toBe(1);
    const [, job] = runners[0]!;
    expect(permissions(job)).not.toBeNull();
    expect(isWriter(job)).toBe(false);
    expect(job).not.toMatch(/GH_TOKEN|GITHUB_TOKEN|github\.token|secrets\./);
    // checkout must not leave the token in .git for the script to find.
    for (const s of steps(job).filter((s) => s.includes("actions/checkout"))) {
      expect(s).toMatch(/persist-credentials:\s*false/);
    }
  });

  it("never runs upstream or artifact code in a job that can write", () => {
    const writers = Object.values(jobs()).filter(isWriter);
    expect(writers.length).toBeGreaterThan(0);
    for (const job of writers) {
      expect(job).not.toMatch(/update-from-upstream\.sh|upstream\/main/);
      // Data only: no interpreter, no sourcing, nothing made executable, no checked-out code.
      expect(job).not.toMatch(/\b(bash|sh|source|node|bun|bunx|npm|npx|python3?|make|chmod)\s/);
      expect(job).not.toMatch(/(^|\s)\.\/|(^|\s)\.\s+\S|\$RUNNER_TEMP\/\S+\.sh/m);
      expect(job).not.toMatch(/actions\/checkout/);
      // It pushes only the bot branch, after checking the bundle.
      expect(job).toMatch(/git bundle verify/);
      expect(job).toMatch(/refs\/heads\/\$UPDATE_BRANCH:refs\/heads\/\$UPDATE_BRANCH/);
      expect(job).not.toMatch(/HEAD:refs\/heads/);
    }
  });

  it("validates the read-only job's outputs before the write job uses them", () => {
    const writer = Object.values(jobs()).find(isWriter)!;
    expect(writer).toMatch(/\[0-9a-f\]\{7,40\}/);
    expect(writer).toMatch(/github\.event\.repository\.default_branch/);
  });
});

describe("all workflows", () => {
  const dir = path.resolve(__dirname, "../.github/workflows");
  const files = ["test.yml", "update-from-upstream.yml"];

  it.each(files)("%s pins every action to a full commit sha", (file) => {
    const uses = [...strip(readFileSync(path.join(dir, file), "utf8")).matchAll(/uses:\s*(\S+)/g)];
    expect(uses.length).toBeGreaterThan(0);
    for (const [, ref] of uses) expect(ref).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
  });

  it.each(files)("%s grants nothing at workflow level", (file) => {
    expect(strip(readFileSync(path.join(dir, file), "utf8"))).toMatch(/^permissions:\s*\{\}\s*$/m);
  });
});
