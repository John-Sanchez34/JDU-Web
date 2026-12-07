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

/**
 * The env guard in lib/env.ts would otherwise first run inside `next build` —
 * after `drizzle-kit migrate` has already changed the production schema.
 */
describe("vercel-build validates the environment before migrating", () => {
  const script = (JSON.parse(readFileSync("package.json", "utf8")) as {
    scripts: Record<string, string>;
  }).scripts["vercel-build"] ?? "";

  it("runs scripts/check-env.ts before drizzle-kit migrate", () => {
    const check = script.indexOf("scripts/check-env.ts");
    const migrate = script.indexOf("drizzle-kit migrate");
    expect(check).toBeGreaterThanOrEqual(0);
    expect(migrate).toBeGreaterThan(check);
  });

  function runCheck(extra: Record<string, string>) {
    return spawnSync("npx", ["tsx", "scripts/check-env.ts"], {
      env: {
        ...process.env,
        VERCEL_ENV: "production",
        BETTER_AUTH_URL: "https://studio.example.org",
        EMAIL_FROM: "Studio <noreply@studio.example.org>",
        DATABASE_URL_UNPOOLED: "postgresql://u:p@ep-direct-1.us-east-1.aws.neon.tech/db",
        E2E_SKIP_EMAIL_VERIFICATION: "",
        EMAIL_TRANSPORT: "",
        ...extra,
      },
      encoding: "utf8",
      shell: true,
    });
  }

  it("check-env passes a valid production environment", () => {
    const result = runCheck({});
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  }, 30_000);

  it("check-env fails a bad production environment and names the variable", () => {
    const result = runCheck({ BETTER_AUTH_URL: "http://studio.example.org" });
    expect(result.status).not.toBe(0);
    // Exactly the one-line reason, not a stack trace from inside lib/env.ts.
    expect(result.stderr.trim()).toBe(
      "BETTER_AUTH_URL must use https in production — links in mail would be insecure.",
    );
  }, 30_000);
});
