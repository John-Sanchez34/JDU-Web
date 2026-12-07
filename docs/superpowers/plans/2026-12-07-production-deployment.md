# Production Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take JDU-Web from local-only to a public production site on the studio's own domain, with email sent from that domain.

**Architecture:** The Next.js app runs on Vercel (Fluid compute, Node runtime). Postgres runs on Neon, in the same AWS region as the Vercel functions. Resend keeps sending all email, now from a domain verified with SPF, DKIM and DMARC. Only `main` deploys. Every production build runs the Drizzle migrations first, then `next build`. Part A is the code changes, which an agent can do. Part B is the dashboard and DNS work, which John has to do himself because it needs his accounts and billing.

**Tech Stack:** Next.js 16.3.1, Postgres via `pg` + Drizzle, Better Auth, Resend, Vercel, Neon, `@vercel/functions`.

**Spec:** No separate design doc. The decisions come from the conversation of 2026-12-07 (John said "just pick a setup") and from `docs/superpowers/specs/2026-08-14-dance-studio-website-design.md` §10, which recommends sending email from the studio's own domain. The decisions are listed below so this plan can be read on its own.

## Decisions (Claude's calls, made at John's request)

| Decision | Choice | Why |
|---|---|---|
| App host | Vercel **Pro** ($20/mo) | Standard home for Next.js. `after()` works there out of the box through `waitUntil`. The Hobby tier only allows non-commercial use, and this is a business site. |
| Database | Neon Postgres, pooled connection for the app, direct connection for migrations | Its free tier fits a single studio. Pooling protects against connection exhaustion from serverless functions. |
| Region | Vercel `iad1` + Neon `aws-us-east-1` | Each database query from a function stays inside one region. |
| Postgres version | 18 if Neon offers it, otherwise 17 | Local is 18. The migrations use nothing newer than `gen_random_uuid()` (checked). |
| Email | Resend from `noreply@<studio-domain>` | The spec recommends it, and it improves deliverability. **Resend's free tier caps at 100 emails/day.** Move to Pro ($20/mo) before the first announcement to more than ~90 families. |
| Domain | Any registrar. Cloudflare Registrar suggested (sells at cost) | DNS records for Vercel and Resend are added wherever the domain's DNS is hosted. |
| Preview deployments | **Off.** Only `main` deploys | A preview pointed at a copy of production data could email real families. Previews come back only with an email sink, and that is out of scope here. |
| Migrations | Run automatically in the production build, before `next build` | One less manual step. The risk: if the build fails, the schema is already ahead of the running code. All 7 existing migrations are additive. A destructive migration needs a manual, staged rollout. |

## Global Constraints

- Production rules apply only when `VERCEL_ENV === "production"`. Local `npm run build` reads `.env`, where `BETTER_AUTH_URL=http://localhost:3000`, and it must keep passing. E2E runs `next dev`, so it is unaffected either way.
- `lib/env.ts` must stay server-only and keep exporting `env` with the same five keys. No existing import site changes.
- No new runtime dependency except `@vercel/functions`.
- Nothing in Part A may require a Vercel, Neon or Resend account to test.
- The full verification gate before merge, as in every phase: `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`.
- Habit from Phase 3b: verify each new test by mutation. Break the rule it pins, confirm exactly that test goes red, and restore.

## Review Focus

1. **A test-only switch leaks into production.** `E2E_SKIP_EMAIL_VERIFICATION=true` would let anyone sign in without verifying their email. Expected: production refuses to start. Pinned in Task 1.
2. **`BETTER_AUTH_URL` left on localhost or `http://`.** Every verification and unsubscribe link in real mail would be dead. Expected: production refuses to start. Pinned in Task 1.
3. **`EMAIL_FROM` still the placeholder `example.com`.** Resend rejects unverified senders, so every message fails. Expected: production refuses to start. Pinned in Task 1.
4. **Migrations run through the pooler.** Neon's pooled endpoint runs PgBouncer in transaction mode, which can break multi-statement migrations. Expected: drizzle-kit uses `DATABASE_URL_UNPOOLED` when it is set. Pinned in Task 2, Step 3.
5. **A Neon cold start delays the first request after idle.** The free tier suspends compute after 5 minutes. Expected: the first page load is slow but succeeds. This is accepted, not tested. It is recorded in the README so nobody chases it as a bug.

---

# Part A — Code (agent)

### Task 1: Production environment guard

**Files:**
- Modify: `lib/env.ts`
- Test: `tests/unit/env.test.ts` (create)

**Interfaces:**
- Produces: `export function parseEnv(source: Record<string, string | undefined>): Env` and `export type Env = { DATABASE_URL: string; BETTER_AUTH_SECRET: string; BETTER_AUTH_URL: string; RESEND_API_KEY: string; EMAIL_FROM: string }`. `export const env = parseEnv(process.env)` stays as is.

- [ ] **Step 1: Write the failing tests** in `tests/unit/env.test.ts`. Build a `base` object with five valid values (`BETTER_AUTH_URL: "https://studio.example.org"`, `EMAIL_FROM: "Studio <noreply@studio.example.org>"`, a 32-char secret). Then:
  - `accepts a valid production environment`: `parseEnv({ ...base, VERCEL_ENV: "production" })` returns the five keys and nothing else.
  - `outside production, localhost and http are allowed`: `parseEnv({ ...base, BETTER_AUTH_URL: "http://localhost:3000" })` does not throw.
  - `production rejects an http auth URL`: `{ ...base, VERCEL_ENV: "production", BETTER_AUTH_URL: "http://studio.example.org" }` throws `/https/`.
  - `production rejects a localhost auth URL`: `BETTER_AUTH_URL: "https://localhost:3000"` throws `/localhost/`.
  - `production rejects the placeholder sender`: `EMAIL_FROM: "Dance Studio <noreply@example.com>"` throws `/EMAIL_FROM/`. (The domain is matched exactly as `@example.com>`/`@example.com` at the end, so `studio.example.org` in `base` must pass.)
  - `production rejects E2E_SKIP_EMAIL_VERIFICATION`: any non-empty value throws `/E2E_SKIP_EMAIL_VERIFICATION/`.
  - `production rejects EMAIL_TRANSPORT`: any non-empty value throws `/EMAIL_TRANSPORT/`.
  - `preview is not production`: `VERCEL_ENV: "preview"` with an http URL does not throw.

- [ ] **Step 2: Run to verify it fails**
  Run: `npx vitest run tests/unit/env.test.ts`
  Expected: FAIL, `parseEnv` is not exported.

- [ ] **Step 3: Implement `parseEnv` in `lib/env.ts`.** Keep `envSchema` as is and parse the five keys from it (so only those keys come back). Then, if `source.VERCEL_ENV === "production"`, throw an `Error` whose message names the offending variable for each rule in Step 1. Add a comment above the rules explaining why they are keyed on `VERCEL_ENV` and not `NODE_ENV`: local `next build` runs as production against a localhost `.env`.

- [ ] **Step 4: Run to verify it passes**
  Run: `npx vitest run tests/unit/env.test.ts`, then `npm test` and `npm run typecheck`
  Expected: all PASS.

- [ ] **Step 5: Mutation check.** Delete the E2E rule. Exactly one test must go red. Restore it. Repeat for the https rule.

- [ ] **Step 6: Commit**
  ```bash
  git add lib/env.ts tests/unit/env.test.ts
  git commit -m "feat: refuse to boot production with test switches or placeholder config"
  ```

### Task 2: Vercel + Neon wiring and deploy docs

**Files:**
- Modify: `db/index.ts`, `drizzle.config.ts`, `.env.example`, `README.md`, `package.json`
- Create: `vercel.json`

**Interfaces:**
- Consumes: `env` from Task 1 (unchanged shape).
- Produces: a `vercel-build` npm script; `DATABASE_URL_UNPOOLED` as an optional, migration-only variable.

- [ ] **Step 1: Install** `npm install @vercel/functions` (runtime dependency, exact version pinned by the lockfile).

- [ ] **Step 2: In `db/index.ts`**, call `attachDatabasePool(pool)` from `@vercel/functions` right after creating the `Pool`. It lets Vercel close idle clients before a function instance is suspended. Outside Vercel it does nothing, so `set-role` and the tests are unaffected.

- [ ] **Step 3: In `drizzle.config.ts`**, use `process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL`, with a one-line comment: migrations must not go through Neon's transaction-mode pooler.

- [ ] **Step 4: Add the script** `"vercel-build": "drizzle-kit migrate && next build"` to `package.json`.

- [ ] **Step 5: Create `vercel.json`:**
  ```json
  {
    "$schema": "https://openapi.vercel.sh/vercel.json",
    "buildCommand": "npm run vercel-build",
    "regions": ["iad1"],
    "git": { "deploymentEnabled": { "*": false, "main": true } }
  }
  ```

- [ ] **Step 6: `.env.example`.** Add a commented `# DATABASE_URL_UNPOOLED=` line and say it is set only in production, for migrations. Under `E2E_SKIP_EMAIL_VERIFICATION` and `EMAIL_TRANSPORT`, note that production now refuses to boot if either one is set.

- [ ] **Step 7: README.** Add a "Deploying" section covering: the stack table from Decisions; which env vars go in Vercel (Production scope only); that `main` auto-deploys and migrates; that previews are off and why; that destructive migrations need a manual rollout; the Neon cold-start note (Review Focus 5); the Resend 100/day free-tier cap; and how to make the first admin (Part B, step 8). Also add a line to "Conventions that matter": production rules key on `VERCEL_ENV`.

- [ ] **Step 8: Verify the full gate**
  Run: `npm run typecheck && npm test && npm run build && npm run test:e2e`
  Expected: typecheck clean, all unit/integration tests pass, build succeeds with the local `.env`, e2e 13/13, every `provider_message_id` begins `capture-`.

- [ ] **Step 9: Commit**
  ```bash
  git add db/index.ts drizzle.config.ts vercel.json package.json package-lock.json .env.example README.md
  git commit -m "feat: deploy to Vercel with Neon, migrating on each production build"
  ```

Before merging Part A, run `/code-review ultra` on the branch. Phase 3b showed it is cheapest before the merge. After that, `superpowers:finishing-a-development-branch`.

---

# Part B — Go-live runbook (John)

Do these in order. Each step ends with a check.

1. **Domain.** Register the studio's domain. Check: you can reach its DNS settings.
2. **Neon.** Create a project with Postgres 18 (or 17) in `aws-us-east-1`. Copy both connection strings: the **pooled** one (host contains `-pooler`) and the **direct** one. Check: `psql "<direct url>" -c "select 1"` returns 1.
3. **Resend.** Add the domain and put the SPF and DKIM records it shows into DNS. Also add DMARC: a TXT record at `_dmarc` with `v=DMARC1; p=none; rua=mailto:<your address>`. Create a production API key restricted to sending from this domain. Check: Resend shows the domain **Verified**.
4. **Vercel.** Create a **Pro** team and import the GitHub repo. Framework is Next.js; `vercel.json` covers the rest. Check: the project exists. A first deploy will fail without env vars, and that is expected.
5. **Environment variables** (Production scope only):
   - `DATABASE_URL`: Neon pooled URL
   - `DATABASE_URL_UNPOOLED`: Neon direct URL
   - `BETTER_AUTH_SECRET`: a new one from `openssl rand -base64 32`. Do **not** reuse the local one.
   - `BETTER_AUTH_URL`: `https://<studio-domain>`
   - `RESEND_API_KEY`: the production key from step 3
   - `EMAIL_FROM`: `<Studio Name> <noreply@<studio-domain>>`
   - Do **not** set `E2E_SKIP_EMAIL_VERIFICATION` or `EMAIL_TRANSPORT`. Production will refuse to start if you do.
6. **Custom domain.** In Vercel, add the apex and `www`, redirect `www` to the apex, and add the DNS records it asks for. Check: `https://<studio-domain>` serves a certificate.
7. **Deploy.** Redeploy `main`. Check: the build log shows the migrations applied, the home page loads, and Neon's table list shows the schema.
8. **First admin.** Sign up on the live site with your own email and click the verification link. That proves email delivery works end to end. Then promote yourself from your machine:
   `DATABASE_URL="<neon direct url>" npm run set-role -- <you>@<domain> admin`
   Check: `/admin` loads after you sign in again.
9. **Smoke test with real mail.** Create the season and one class. With a second test family account, request a seat; you get the request email. Confirm it; you get the confirmation email. Post an announcement to yourself only, check it isn't in spam, and click its unsubscribe link (it should show the confirm page, not opt you out). Check `/admin/emails`: no failures.
10. **Hand it to the studio.** Make the staff accounts with `set-role` (role `staff`), walk the owner through running a season, and delete the smoke-test data.

**Monthly cost at launch:** Vercel Pro $20, Neon $0 (free tier), Resend $0 → $20 once announcements outgrow 100/day, plus the domain (about $10–15/yr).
