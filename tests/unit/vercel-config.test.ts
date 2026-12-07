import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * "Only main deploys" is a safety rule, not a preference: a preview pointed at
 * a copy of production data could email real families. These tests pin it
 * twice, because Vercel documents its branch keys only as "minimatch syntax",
 * where `*` does not match across `/`.
 */
const config = JSON.parse(readFileSync("vercel.json", "utf8")) as {
  ignoreCommand: string;
  git: { deploymentEnabled: Record<string, boolean> };
};

const otherBranches = [
  "feature-x",
  "feature/x",
  "dependabot/npm_and_yarn/next-16.4.0",
  "claude/fix-something",
];

// Vercel's documented rule: a branch deploys if any matching key is true, and
// a branch that matches no key deploys by default.
function deploys(branch: string): boolean {
  const matches = Object.entries(config.git.deploymentEnabled).filter(([glob]) =>
    matchesGlob(branch, glob),
  );
  return matches.length === 0 || matches.some(([, enabled]) => enabled);
}

// Vercel's Ignored Build Step: exit 0 cancels the build, exit 1 runs it.
function ignoreCommandBuilds(branch: string): boolean {
  const result = spawnSync("sh", ["-c", config.ignoreCommand], {
    env: { ...process.env, VERCEL_GIT_COMMIT_REF: branch },
  });
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`ignoreCommand exited ${result.status}: ${result.stderr}`);
  }
  return result.status === 1;
}

describe("vercel.json deploys main and nothing else", () => {
  it("deploymentEnabled lets main deploy", () => {
    expect(deploys("main")).toBe(true);
  });

  it.each(otherBranches)("deploymentEnabled blocks %s", (branch) => {
    expect(deploys(branch)).toBe(false);
  });

  it("ignoreCommand builds main", () => {
    expect(ignoreCommandBuilds("main")).toBe(true);
  });

  it.each(otherBranches)("ignoreCommand cancels %s", (branch) => {
    expect(ignoreCommandBuilds(branch)).toBe(false);
  });
});
