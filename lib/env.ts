import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
  BETTER_AUTH_URL: z.url(),
  RESEND_API_KEY: z.string().min(1),
  EMAIL_FROM: z.string().min(1),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Validates an environment and returns only the keys the application reads.
 *
 * The production rules are keyed on VERCEL_ENV, not NODE_ENV: a local
 * `next build` runs as NODE_ENV=production against a `.env` whose auth URL is
 * http://localhost, and must keep working. VERCEL_ENV is "production" only on
 * a real production deployment.
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const parsed = envSchema.parse(source);

  if (source.VERCEL_ENV === "production") {
    const authUrl = new URL(parsed.BETTER_AUTH_URL);
    if (authUrl.protocol !== "https:") {
      throw new Error("BETTER_AUTH_URL must use https in production — links in mail would be insecure.");
    }
    if (authUrl.hostname === "localhost" || authUrl.hostname === "127.0.0.1") {
      throw new Error("BETTER_AUTH_URL points at localhost in production — every emailed link would be dead.");
    }
    if (/@example\.com>?\s*$/i.test(parsed.EMAIL_FROM)) {
      throw new Error("EMAIL_FROM is still the example.com placeholder — Resend would reject every send.");
    }
    if (source.E2E_SKIP_EMAIL_VERIFICATION) {
      throw new Error("E2E_SKIP_EMAIL_VERIFICATION is set in production — it disables email verification at sign-in.");
    }
    if (source.EMAIL_TRANSPORT) {
      throw new Error("EMAIL_TRANSPORT is set in production — it is a test-only switch.");
    }
    // Read only by drizzle.config.ts. Without it, migrations would fall back to
    // DATABASE_URL — Neon's transaction-mode pooler — without a word.
    if (!source.DATABASE_URL_UNPOOLED) {
      throw new Error("DATABASE_URL_UNPOOLED is not set in production — migrations need Neon's direct connection.");
    }
    if (new URL(source.DATABASE_URL_UNPOOLED).hostname.includes("-pooler")) {
      throw new Error("DATABASE_URL_UNPOOLED points at Neon's -pooler host — it must be the direct connection.");
    }
  }

  return parsed;
}

/**
 * Validated server environment. Importing this from client code is a bug —
 * it would leak secrets into the browser bundle.
 */
export const env = parseEnv(process.env);
