/**
 * Validates the environment and exits non-zero if it is wrong.
 *
 *   tsx scripts/check-env.ts
 *
 * Runs first in `vercel-build`, before `drizzle-kit migrate`, so a
 * misconfigured production deploy fails before it touches the database. The
 * rules themselves live in `lib/env.ts` (`parseEnv`), which is tested; this
 * file only runs them and reports.
 */
async function main(): Promise<void> {
  try {
    // Imported here, not at the top: lib/env.ts validates process.env as it
    // loads, and a static import would throw before this catch could report.
    await import("@/lib/env");
    console.log("Environment OK.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

void main();
