# Private integration and rollout review

This branch enables a signed private runtime peer, dark-launched: with no enrolled family it changes nothing in production. The active dispatch profile is deliberately limited to explicitly allowlisted synthetic families, adult grocery addition of one item, and the existing app effect authority. An enrolled call that the runtime cannot confirm fails closed; there is no app-local fallback for it. Calls from families that are not enrolled never reach the runtime. Scripted inference in the private rehearsal is not evidence of a paid model integration or production capacity.

## Deployment checklist (not executed)

- Obtain the exact 193-record production migration ledger as an approved offline export. The retained historical 192-record audit is not that baseline. Run `node scripts/bubaly-integration-migration-manifest.mjs ledger.json`. Review each ordered filename, SHA256 and statement flag. The checked-in inventory deliberately reports unknown pending status without this baseline; do not apply it wholesale.
- Review the two new app migrations: runtime operation outbox with immutable payload and native task attachment; sticky private confirmed-account admission. The latter does not backfill older accounts. Review account eligibility/backfill separately, preserving child/invitation/household boundaries.
- Apply runtime lifecycle migration with an owner-only migration job, never API/worker owner credentials. Provision main restricted role first, then a distinct lifecycle login with its own password and capability proof. Both must be NOSUPERUSER/NOBYPASSRLS. Check all role attestations after provisioning.
- Create an Ed25519 signing key outside the application. Configure the API public key map and app private signing key under a stable key ID. Rotate by overlapping public key IDs, then retiring old callers. Validate fixed peer origin and network controls.
- Review production policy separately. The synthetic family allowlist is not a production authorization policy. Do not enable broad production traffic using this rehearsal descriptor.
- Build API with `pnpm --filter @rakazo/api build`; worker with `pnpm --filter @rakazo/worker build`. Start `node apps/api/dist/index.js` and `node apps/worker/dist/index.js`. Use the repository-pinned pnpm and supported Node versions (API repository: Node ^24.15 or >=26; web app: >=24.21 <25). Generate Prisma client during build; preserve verified engine artifacts or use its supported bundled generator in restricted environments.
- Runtime database requires PostgreSQL 18 and the native migration set, durable Graphile wakeups, shared encryption keys, and persistent runtime storage appropriate to the chosen sandbox/provider. The app database rehearsal uses PostgreSQL 15.20 with pgcrypto, pg_trgm, moddatetime, vector. These are separate databases and credentials.
- Run API and worker as separate supervised processes. Keep worker graceful termination consistent with existing compose's 50-minute grace period and health checks. Existing worker config uses a 64 MB semi-space; this is not a total memory limit. Graphile worker DB_POOL_MAX must be at least 6 (default 8); GRAPHILE_WORKER_CONCURRENCY defaults to 4 for general jobs. Observed idle synthetic RSS was about 476 MiB API / 290 MiB worker, not a capacity guarantee. No source-defined production RAM minimum was established; measure representative native/model/sandbox concurrency and set memory/worker concurrency limits before rollout. The scripted synthetic run cannot size production.
- Verify normal signup, original confirmation link, one bot binding, Studio CAS/readback, signed task, terminal receipt, unique effect, in-flight/completed retries, revoked membership and cross-account denial on the actual release artifacts.

## Required configuration names (no values)

| Service / target | Names | Secret |
|---|---|---|
| Web, browser public build | NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, NEXT_PUBLIC_APP_URL | No (anon key is public; enforce RLS) |
| Web, server | SUPABASE_SERVICE_ROLE_KEY, BOT_RUNTIME_PRIVATE_KEY | Yes |
| Web, server | BOT_RUNTIME_ORIGIN, BOT_RUNTIME_KEY_ID, BOT_BRIDGE_SYNTHETIC_FAMILIES | No |
| Native API, server | DATABASE_URL, BOT_LIFECYCLE_DATABASE_URL, BETTER_AUTH_SECRET, ENCRYPTION_KEY, SCREEN_PROXY_SECRET | Yes; use distinct required security domains |
| Native API, server | BOT_APP_PUBLIC_KEYS, BOT_BRIDGE_SYNTHETIC_FAMILIES, BETTER_AUTH_URL, API_RUN_EXECUTION, API_HOST, API_PORT, API_URL, WEB_ORIGIN, WAKEUP_DRIVER, AGENT_RUNTIME, DATA_DIR, SANDBOX_PROVIDER, SIGNUPS_ENABLED | No |
| Native worker, server | DATABASE_URL, ENCRYPTION_KEY, BETTER_AUTH_SECRET, SCREEN_PROXY_SECRET | Yes; share only where native architecture requires |
| Native worker, server | WAKEUP_DRIVER, AGENT_RUNTIME, DATA_DIR, SANDBOX_PROVIDER; DB_POOL_MAX, GRAPHILE_WORKER_CONCURRENCY, chosen model/provider configuration | No; provider credentials are separately secret |
| Native migration job | DATABASE_MIGRATION_URL, DATABASE_URL, BOT_LIFECYCLE_DATABASE_URL | Yes; migration-owner URL only in job |
| Private fixture, web only | AI_PROVIDER_STUB, E2E_PROVIDER_STUB, AI_PROVIDER_STUB_DIR, VERCEL_GIT_COMMIT_SHA (build input), BUBALY_BUILD_REVISION (compiled output) | No; test-only flags must not be enabled in production |
| Private fixture, runtime only | PI_DEFAULT_PROVIDER, PI_DEFAULT_MODEL, EMAIL_EMULATOR, BILLING_EMULATOR, CONTENT_ENCRYPTION, GIT_SHA | No; scripted/emulator settings are not production configuration |
| Private Auth | GOTRUE_DB_DATABASE_URL, GOTRUE_JWT_SECRET | Yes |
| Private Auth | GOTRUE_API_HOST, GOTRUE_API_PORT, API_EXTERNAL_URL, GOTRUE_SITE_URL, GOTRUE_URI_ALLOW_LIST, GOTRUE_DB_DRIVER, GOTRUE_JWT_ISSUER, GOTRUE_JWT_AUD, GOTRUE_JWT_DEFAULT_GROUP_NAME, GOTRUE_JWT_ADMIN_ROLES, GOTRUE_DISABLE_SIGNUP, GOTRUE_EXTERNAL_EMAIL_ENABLED, GOTRUE_MAILER_AUTOCONFIRM, GOTRUE_SMTP_HOST, GOTRUE_SMTP_PORT, GOTRUE_SMTP_ADMIN_EMAIL, GOTRUE_SMTP_SENDER_NAME, GOTRUE_MAILER_URLPATHS_CONFIRMATION, GOTRUE_RATE_LIMIT_EMAIL_SENT, GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION | No |
| Private PostgREST | PGRST_DB_URI, PGRST_JWT_SECRET | Yes |
| Private PostgREST | PGRST_DB_SCHEMAS, PGRST_DB_ANON_ROLE, PGRST_SERVER_HOST, PGRST_SERVER_PORT, PGRST_ADMIN_SERVER_PORT | No |

Never commit private fixture JSON, email confirmation links, access tokens, credentials, or raw private service logs. Mobile browser coverage uses Chromium device emulation, not a physical mobile device.

## Rollback

Disable new runtime admissions first; preserve immutable operations, task IDs and receipts for reconciliation while their account and family still exist. This rollback guidance never overrides normal account/family erasure. Do not retry an uncertain task under a new key. Drain native jobs and reconcile effects before rolling API/worker binaries back. Revoke the dedicated app-signing key and lifecycle login if disabling the peer. Preserve existing bot ownership/Studio revisions. Do not drop either outbox or binding tables during rollback. Restore compatible web binaries and reviewed configuration; use forward database corrections rather than destructive automatic down migrations. Never remove sticky child restrictions as part of rollback.

## Automated private gate

The checked-in `scripts/bubaly-native-fixture` supervisors use only private sockets/loopback listeners. Supply `BUBALY_NATIVE_RUNTIME_ROOT` (the preserved verification runtime directory), `BUBALY_APP_ROOT`, and `BUBALY_BOT_ROOT` to `native-stack.py`. Its prerequisites are the verified native PG15/PG18 installs, original verification runner, and pinned GoTrue/PostgREST/Mailpit/Storage component binaries under that runtime directory. The native build provenance and original 462-migration/189-access-check attestations remain in the separate verification workspace. Run `runtime-bootstrap.mts` with its generated private JSON path using the bot repository's `tsx` loader, then run `application-stack.py` with `BUBALY_INTEGRATION_FIXTURE` pointing to that JSON. The JSON and all private logs must remain outside either repository.

Run `BUBALY_INTEGRATION_FIXTURE=... npx playwright test -c playwright.bot-integration.config.ts`. The suite creates synthetic email accounts through the normal UI and original confirmation email. Its fixture control only permits allowlisting a family containing a matching synthetic account; it cannot select arbitrary upstream hosts. A response barrier forwards the real native task result unchanged and permits an in-flight retry before the canonical app effect. Test reports attach only native IDs, revisions, counts and receipt hashes.

Local fixes necessary for this sandbox included a consistent `localhost` web origin, the normal GoTrue JWT issuer setting, gateway CORS/HEAD forwarding, and creating the Graphile schema before provisioning its runtime grants. Authentication checks were retained.

The canonical AI write gate sends a call to the runtime only for a family listed in `BOT_BRIDGE_SYNTHETIC_FAMILIES`, and only its `groceries.addItems`. Every other family and tool keeps the app's own path, so a deployment without the runtime behaves exactly as before. For an enrolled call the bridge fails closed: missing peer configuration rejects the write before any domain effect, existing request retries retain their key, and an unavailable peer or unconfirmed receipt never enables local execution. `tests/bubaly-runtime-required.test.ts` covers the missing-configuration denial and which calls the bridge takes.


## Account and family erasure

The existing family-erasure policy requires cascades for family-scoped tables except its explicitly named retention exceptions. Bot operations are not an exception. Both operation parent foreign keys use ON DELETE CASCADE; deleting an Auth account removes only that actor's operation rows and private admission, while deleting a family removes its operation rows without deleting surviving Auth accounts or other families. A surviving account's private admission/child hold is account-scoped and is not cleared by family erasure. The actor index supports account cleanup; the existing unique index already leads on family_id.

An in-flight dispatch does not hold a database transaction open. Its late acknowledgment must update exactly one existing operation row; after parent erasure it updates none and the adapter rejects before the effect gate. A stale retry revalidates membership/account and cannot recreate a row referencing an erased parent. The existing canonical grocery family/list/created_by foreign keys also serialize parent deletion versus insertion: an insert after deletion fails, and an insert committed before erasure follows the existing CASCADE/SET NULL domain policy. No new upsert fallback, parent resurrection, or cross-member cleanup is introduced.

Regression coverage: docs/audit/bubaly-runtime-erasure-check.sql exercises account/family cascades, survivor isolation, late acknowledgment, late effect FK refusal and retry refusal in real PostgreSQL; tests/bubaly-runtime-erasure.test.ts holds a valid native response across account/family erasure and includes a successful live-parent control; tests/e2e/bubaly-runtime-erasure.spec.ts uses real GoTrue admin deletion and service-role family deletion. The migrations remain unapplied to production and are edited directly.
