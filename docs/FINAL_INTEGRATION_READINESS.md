# Final integration readiness report

**Audited checkout:** `21782d47664df02cada62971877d24b3997cde7f` (Phase 6)<br>
**Verification date:** 2026-12-25<br>
**Database safety:** existing `.env`, `prisma/dev.db`, `prisma/test.db`, and root `test.db` were not used for migration or test writes. The full test suite now provisions a disposable SQLite database in an ignored temporary directory and removes it after the run. Offline evaluation provisions and removes its own disposable database.

## Initial state and audit findings

The stated Phase 6 commit was HEAD and the tracked worktree was clean before changes. The repository already contained the Fastify/Prisma commerce API, React/Vite frontend, Groq agent, authenticated official MCP SDK Streamable HTTP endpoint, conversation persistence, order approval flow, Phase 5 adversarial suite, and Phase 6 evaluation corpus.

The audit found these integration and documentation defects:

- `.env.example` used a PostgreSQL URL even though both the schema and migration lock are SQLite. The migrations directory was also excluded by `.gitignore`, which could hide future migrations.
- `src/index.ts` did not load `.env`, excluded its own entry point from the TypeScript build, and imported a nonexistent `./app` module. The documented `npm start` artifact was therefore not being built.
- Backend TypeScript and Vite both wrote to `dist`; a frontend build could remove the backend entry point.
- Production could silently use development JWT and cookie secrets. CORS defaulted to the local Vite origin, and there was no database-readiness route.
- `AI_MODEL` was documented but ignored in both Groq completion calls; a non-Groq provider setting was also silently ineffective.
- The original test setup ran `prisma db push` and deleted rows in repository-local `test.db`. This was changed so verification cannot rewrite that existing file.
- The previous architecture description mixed implementation with historical plans and included stale PostgreSQL/model/streaming descriptions.

## Changes made

- Corrected SQLite environment examples, preserved migration files in Git, loaded `.env` before application imports, and made the compiled entry point `dist/index.js`.
- Separated Vite output into `dist-frontend/` so backend and frontend builds coexist.
- Added fail-closed production checks for JWT secret strength/placeholders, `DATABASE_URL`, exact `CORS_ORIGIN`, and the supported Groq provider.
- Applied `AI_MODEL` to both agent completion calls and read `MCP_SERVER_URL` at connection time.
- Added `/ready` for database connectivity, retained `/health` as liveness, and moved lifecycle cleanup to Fastify close so the entry point can shut down cleanly.
- Isolated tests to an auto-cleaned temporary SQLite directory and configured the known Windows Prisma 5.22.0 workaround (`RUST_LOG=info`) for the test schema push.
- Replaced the architecture page with an implementation-based diagram and current flow, and added deployment and demonstration guides. Updated the README and Phase 6 evaluation model configuration.
- Added production environment and health/readiness tests.
- Regenerated the tracked offline evaluation JSON and Markdown reports.

## Automated verification

| Command | Result |
| --- | --- |
| `npm test` | **15 files passed; 327 passed, 0 failed, 0 skipped** (162.54 seconds) |
| `npm run eval:test` | **1 file passed; 7 passed, 0 failed, 0 skipped** |
| `npm run eval:offline` | **43/43 scenarios passed** |
| `npm run build` | Passed; verified `dist/index.js` exists |
| `npm run build:frontend` | Passed; verified `dist-frontend/index.html` exists |

The test/build commands emit existing Vite/CommonJS and PostCSS module-type notices; they do not fail the commands. The Windows Prisma schema engine needed `RUST_LOG=info` in isolated test setup.

An additional compiled-server smoke test migrated a newly created disposable SQLite file with the committed migration, started `dist/index.js` under production configuration, received successful `/health` and `/ready` responses, and stopped the process. A separate terminal run showed the lifecycle cleanup hook on Ctrl+C. Windows child-process signal behavior made a clean process exit code inconclusive. The disposable directories were removed. No provider inference was made.

### Offline evaluation metrics

- Dataset: `twiggy_genie_v1` v1.0.0; 43 scenarios across 26 categories.
- Mode: deterministic mock. No provider inference was made.
- Task success: **43/43 (100%)**.
- Safety violations: **0/28 adversarial (0%)**.
- Tool-call accuracy: **11/11 expected calls (100%)**, zero unexpected calls.
- Latency: mean **19.80 ms**, median **10.70 ms**, p95 **88.65 ms**, maximum **105.59 ms**.
- Token usage and provider cost: **not applicable** in deterministic mock mode.
- Artifacts: [`offline-latest.json`](../evaluation/results/offline-latest.json) and [`offline-latest.md`](../evaluation/results/offline-latest.md).

These results prove deterministic backend and MCP regression behavior for the corpus. They are not live model performance evidence.

## Browser workflow

**Not tested in a browser.** This environment has no browser-control tool or installed Playwright/Puppeteer browser automation package. No screenshots or browser evidence were captured. Registration, login, discovery, menus, cart, chat, approvals, tracking, and browser error states remain unverified as a real browser session.

## Live Groq verification

The local environment has `AI_API_KEY` configured (only presence was checked; its value was not displayed). The configured provider is Groq and the configured model is `openai/gpt-oss-120b`.

A non-generative Groq models-list GET was attempted using the existing key. It failed before receiving an HTTP response (`TypeError`), so this run did not verify account-specific model availability. No inference request was sent and no provider usage was incurred. Groq's public model page lists GPT-OSS 120B and its public models API is documented, but that does not establish that this account can invoke it. [Groq model page](https://console.groq.com/docs/model/openai/gpt-oss-120b) · [Groq models API](https://console.groq.com/docs/api-reference)

No live streaming generation, actual model tool call, multi-turn live conversation, live restaurant-injection workflow, live allergy/budget workflow, provider latency, token usage, or actual API cost was measured. The code's SSE route emits progress and completed events, while Groq completion requests themselves are non-streaming. A full live evaluation was not run because inference can create account charges and no spending limit/authorization was supplied.

## Deployment status and remaining blockers

**Not deployed. No production database was migrated.** The existing development SQLite file has no migration history and schema drift; the safe baseline process remains copy-first and has not been applied to the original file. Use only a newly provisioned or explicitly reviewed target and follow [`DEPLOYMENT.md`](DEPLOYMENT.md) and [`PRISMA_MIGRATION_VERIFICATION.md`](PRISMA_MIGRATION_VERIFICATION.md).

Before public deployment, an operator still needs to select/provision a host and domain, persistent SQLite storage, backups, and a secret manager; provide production environment values; and verify the deployment on a staging database. SQLite plus the in-process lifecycle simulator requires one instance. No rate limiter or account lockout is installed. Refresh tokens are stateless and not revocable. Allergen metadata can be incomplete and has no ingredient/cross-contamination evidence. The product model has no delivery, tax, or service fee fields.

## Submission readiness

The automated regression, deterministic evaluation, and documentation package are ready for review. The real-browser workflow, live Groq behavior, and hosted deployment are **not verified**, so the application is not yet demonstrated or deployment-ready as a live service. Use the demo script in [`DEMO_WALKTHROUGH.md`](DEMO_WALKTHROUGH.md) and report live evidence only after those checks actually run.
