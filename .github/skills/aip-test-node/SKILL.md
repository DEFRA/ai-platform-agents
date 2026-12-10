---
name: aip-test-node
description: 'Write AI Platform Node.js tests with Vitest: backend route integration tests with server.inject and vitest-mongodb, service and adapter tests with nock and port contract tests, frontend controller and Nunjucks component tests, plus the minimum scenarios every route and page must cover. Includes Windows commands. Use when writing or fixing frontend or backend unit and integration tests.'
license: OGL-UK-3.0
---

# Node tests (Vitest)

Each repo's `.github/instructions/testing.instructions.md` gives its setup (helpers, database, mocks); where it differs from this skill or the AICE testing standard, follow the standard and flag the repo rule. All tests live under `tests/`, never beside the source: `tests/unit/` for a test that calls a module (mirrors `src/`), `tests/integration/` for a test that drives an entry point such as a route or plugin with `server.inject` (mirrors `src/`), and `tests/fixtures/` for shared helpers, fakes and fixtures. Name files `<name>.test.js`. Vitest globals; what to test comes from `aip-test-design`.

**Names** say what the code does, so a failing test explains what broke: `describe('page context')` and `test('includes the signed-in user')`, never `describe('#context')` or `test('Should ...')`.

**Restore what a test changes.** Use `vi.stubEnv('NAME', 'value')` with `afterEach(() => { vi.unstubAllEnvs() })`, never `process.env.X = ...`. For `config.set(...)`, save the original with `config.get` and restore it in `afterEach`.

## Patterns

| Layer               | How                                                                                                                                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend route       | Start the server once per file, `server.inject({ method, url, headers, payload })`, real in-memory MongoDB via `vitest-mongodb` (see any `tests/integration/routes/*.test.js`)                                                                                |
| Backend service     | Call the service with a real collection; inject port fakes only for external systems                                                                                                                                                                          |
| Adapter             | `nock` the HTTP API; run the shared contract (`credential-issuer-contract.js`, `tenant-orchestrator-contract.js`) against it                                                                                                                                  |
| Frontend controller | `server.inject`; backend responses intercepted with `nock` (per AICE §2.4.1, never a `fetch` stub such as `vitest-fetch-mock`); sign-in via `vi.mock` of the repo's `oidc-client.js` helper (see `tests/integration/server/routes/models/controller.test.js`) |
| Component           | `template.test.js` with `tests/fixtures/component-helpers.js`                                                                                                                                                                                                 |

Intercept at the network edge with `nock`, not inside the code under test, and never stub `fetch` or the module that wraps it. `vi.mock()` only for this repo's boundary modules such as the OIDC client. A repo test still using a `fetch` stub is a divergence to migrate to `nock`.

## Minimum scenarios

**Backend route:** success with body and status (201 plus `Location` for creates); 400 for invalid and unknown keys; 401 without identity; 403 wrong role; 404 unknown id; 409 conflict and idempotent replay with the same `idempotency-key`; upstream failure maps to a stable `code`; no secret or personal data in the response or log.

**Frontend page:** GET renders the heading and title; POST without crumb is refused; POST invalid shows the error summary, inline errors and keeps values; POST valid redirects; each API `code` maps to its message; signed-out access redirects to sign-in.

## Gotchas

- Mongo `_id` from `server.inject` results are `ObjectId`s: compare with `.toString()`.
- Windows: `npm test` uses Unix env syntax. Use `run-gates.mjs`, or `$env:TZ='UTC'; npx vitest run <path>` (frontend also `$env:AWS_EMF_ENVIRONMENT='Local'`).
- A test that times out only in a full run under load: re-run it alone before calling it a defect; record both results.
