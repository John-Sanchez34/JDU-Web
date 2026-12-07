import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";

const base = {
  DATABASE_URL: "postgresql://user:pass@db.example.org:5432/jdu_web",
  BETTER_AUTH_SECRET: "a".repeat(32),
  BETTER_AUTH_URL: "https://studio.example.org",
  RESEND_API_KEY: "re_live_key",
  EMAIL_FROM: "Studio <noreply@studio.example.org>",
};

const production = {
  ...base,
  VERCEL_ENV: "production",
  DATABASE_URL_UNPOOLED: "postgresql://user:pass@ep-direct-123.us-east-1.aws.neon.tech/jdu_web",
};

describe("parseEnv", () => {
  it("accepts a valid production environment", () => {
    expect(parseEnv(production)).toEqual(base);
  });

  it("outside production, localhost and http are allowed", () => {
    expect(() => parseEnv({ ...base, BETTER_AUTH_URL: "http://localhost:3000" })).not.toThrow();
  });

  it("production rejects an http auth URL", () => {
    expect(() =>
      parseEnv({ ...production, BETTER_AUTH_URL: "http://studio.example.org" }),
    ).toThrow(/https/);
  });

  it("production rejects a localhost auth URL", () => {
    expect(() => parseEnv({ ...production, BETTER_AUTH_URL: "https://localhost:3000" })).toThrow(
      /localhost/,
    );
  });

  it("production rejects the placeholder sender", () => {
    expect(() =>
      parseEnv({ ...production, EMAIL_FROM: "Dance Studio <noreply@example.com>" }),
    ).toThrow(/EMAIL_FROM/);
  });

  it("production rejects E2E_SKIP_EMAIL_VERIFICATION", () => {
    expect(() => parseEnv({ ...production, E2E_SKIP_EMAIL_VERIFICATION: "true" })).toThrow(
      /E2E_SKIP_EMAIL_VERIFICATION/,
    );
  });

  it("production rejects EMAIL_TRANSPORT", () => {
    expect(() => parseEnv({ ...production, EMAIL_TRANSPORT: "capture" })).toThrow(
      /EMAIL_TRANSPORT/,
    );
  });

  it("preview is not production", () => {
    expect(() =>
      parseEnv({ ...base, VERCEL_ENV: "preview", BETTER_AUTH_URL: "http://studio.example.org" }),
    ).not.toThrow();
  });

  it("production requires DATABASE_URL_UNPOOLED", () => {
    expect(() => parseEnv({ ...production, DATABASE_URL_UNPOOLED: undefined })).toThrow(
      /DATABASE_URL_UNPOOLED/,
    );
  });

  it("production rejects an empty DATABASE_URL_UNPOOLED", () => {
    expect(() => parseEnv({ ...production, DATABASE_URL_UNPOOLED: "" })).toThrow(
      /DATABASE_URL_UNPOOLED/,
    );
  });

  it("production rejects a pooled DATABASE_URL_UNPOOLED", () => {
    expect(() =>
      parseEnv({
        ...production,
        DATABASE_URL_UNPOOLED: "postgresql://user:pass@ep-direct-123-pooler.us-east-1.aws.neon.tech/jdu_web",
      }),
    ).toThrow(/pooler/);
  });

  it("outside production, DATABASE_URL_UNPOOLED is optional", () => {
    expect(() => parseEnv(base)).not.toThrow();
  });
});
