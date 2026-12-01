---
name: aip-quality-gates
description: "Run an AI Platform repo's local quality gates with one command and a compact result: exact dependency pins, format, lint, tests, coverage (lines and functions 90, branches 85, changed files too), GitHub Advanced Security alerts, npm audit, Snyk, gitleaks secrets, Actions SHA pins, Terraform fmt, validate and test, tflint, Checkov, actionlint and shellcheck. Use before review, before a PR, after fixes, to check coverage or security, or to decide which tests to run for a change (affected tests or full suite)."
license: OGL-UK-3.0
---

# Quality gates

One script runs what CI runs, plus the security scans, and prints at most a screen of output. Full logs go to files so the agent's context stays small.

```powershell
node <this skill>/scripts/run-gates.mjs --repo <repo path> --quick
node <this skill>/scripts/run-gates.mjs --repo <repo path> --full --out <run folder>/gates
```

`<this skill>` is `ai-platform-agents/.github/skills/aip-quality-gates`. Add `--base <ref>` when the base is not `origin/main` (the script diffs from the merge base), or `--dry-run` to list the planned commands without running them.

The runner allows one gate run per worktree, regardless of mode or output folder. Another run returns `BLOCKED` without running gates; different worktrees can run in parallel. A dry run takes no lock. This does not prevent someone running tests directly.

If a run ended abnormally, its lock may remain. Inspect the reported lock's `owner.json`, confirm that its process and child processes are no longer running on the named host, then remove only that owner file and lock directory before retrying. Do not remove a live or uncertain lock; investigate a stalled run rather than starting another.

| Mode    | Runs                                                                                                                                                                                                                                                                                          | Who                                                                             |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `quick` | exact dependency pins, `format:check`, `lint`, tests (Unix env prefixes handled on Windows), `checks/` in infra, Terraform fmt, validate and tests                                                                                                                                            | Developer and Platform Engineer before handover of medium work                  |
| `full`  | quick, then open GHAS alerts (code, Dependabot, secret; warning), `security-audit` (and `checks/` audit in infra), `npm audit --audit-level=high` (warning), Snyk SCA and Code, gitleaks on the diff, Actions SHA pins (warning), tflint, Checkov (warning), Snyk IaC, actionlint, shellcheck | Reviewer for medium and large; builders before handover of large or shared work |

Coverage comes from `coverage/lcov.info` (or a root `lcov.info`) written during the run. Targets: lines and functions 90 (Defra), branches 85 (as in `ai-platform-workflows`). Totals and every changed file below target count as a failure.

Two switches cut repeat work, and both fail safe (a mismatch runs everything):

- **Docs-only scope (automatic).** When every changed file is Markdown (outside `.github/`), under `docs/` or the licence, the script runs format, lint, the secrets scan and the repo's own `validate` script (links and references) only, plus the build-only `test` of a repo with no unit tests such as discovery-docs, and prints `SCOPE docs-only`. Agent, skill, prompt and workflow files under `.github/` are configuration, never docs-only. `--scope full` forces everything.
- **`--reuse <summary>`.** Every summary carries a `TREE` fingerprint of HEAD, the comparison base, tracked changes and untracked files. Pass the builder's `<run>/gates/<repo>-summary.txt`: if tree and base are identical and that run passed, each quick gate with a `PASS` line there is not run again (shown as `reused`, coverage lines carried with `test`) and every other gate runs, including the scans and linters of `--full`. It prints `REUSED ...` or `REUSE refused: <reason>`.

## Reading the result

```text
GATES ai-platform-backend-api (full)
PASS format 9s
FAIL test 61s  log: .../gates/ai-platform-backend-api-test.log
     | {last 25 lines}
SKIP snyk-sca  snyk not installed
COVERAGE repo lines 94.2 | branches 84.1 | functions 96  (below target: branches 84.1 < 85)
  changed file below target: src/services/x.js lines 75 < 90
RESULT FAIL (1 failed, 0 warnings, 1 skipped, 2 coverage misses)
```

- Read the tail first; open the log only for the failing step, and only the part you need.
- `SKIP` is not a pass. Report every skipped scan with its reason; the Reviewer marks the verdict `BLOCKED` when a required scan cannot run and the user has not waived it.
- `WARN` steps are advisory because the repos are not yet compliant (open GHAS alerts, high-severity audit, tag-pinned Actions, Checkov soft-fail as in CI); record new ones caused by the change as findings. An `npm audit` finding fixed only by a version inside the 7-day package-age window (`min-release-age=7`) is a deferred bump, not a blocker (`aip-run-control`).

## Tools

Defra standards prefer GitHub Advanced Security over Snyk: GHAS results come first; Snyk adds SAST and IaC depth.

| Tool                                      | Setup (once, by the person)                                  | Notes                                                                |
| ----------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------- |
| GitHub CLI                                | `gh auth login`                                              | GHAS alert counts need security read access; no access shows as skip |
| Snyk CLI                                  | `npm install --global snyk` then `snyk auth` (browser OAuth) | Exit 1 = issues (fail); 2 or 3 = could not run (skip)                |
| gitleaks                                  | Install the release binary; on PATH                          | Runs with `--redact`; never print a secret                           |
| Checkov                                   | `pipx install checkov`                                       | Advisory until findings are triaged (infra plan)                     |
| tflint, actionlint, shellcheck, terraform | On PATH                                                      | Same versions as CI where possible                                   |

SonarCloud is not local: read the quality gate and issues through the `sonarqube` MCP server (read-only) or the Web API, see the `aip-code-review` skill.

## Test scope: run what the change can break

Test the area of change first and widen only as risk grows. A run proves something only if the code changed since the last green run; cite that run instead of repeating it.

| Change                                                                                                                                        | While building                                                                                                    | Before handover                                                                                                                                                                                                                                                                                  | Reviewer                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Docs only, or comments                                                                                                                        | Format (and the docs site's own tests)                                                                            | Same                                                                                                                                                                                                                                                                                             | Same; no code suites                                                                                                                                                                                   |
| Lockfile-only dependency bump: `package.json` unchanged, one package moved in `package-lock.json`                                             | `npm ci`; `npm ls <package>` shows only the target version; the lockfile diff touches only that package's entries | `npm audit` at the repo's CI level, then the commands the repo requires before every commit, run once by the builder (its pre-commit script, such as `npm run git:pre-commit-hook`, or the list in its `copilot-instructions.md`); no gate script run. The Releaser's commit runs the hook again | No round: the builder records the package and version, the lockfile diff and the audit line in `log.md`, the Orchestrator checks them; CI's full run on the PR is the suite evidence; G2 still applies |
| Small and isolated: one module, no contract, schema, config or shared helper                                                                  | Affected tests only                                                                                               | Affected tests, format and lint on the repo                                                                                                                                                                                                                                                      | Affected tests, gitleaks on the diff; CI's full run on the PR is the suite evidence                                                                                                                    |
| Medium: several modules in a repo, a new route or page                                                                                        | Affected tests per task                                                                                           | `--quick` once per touched repo                                                                                                                                                                                                                                                                  | `--full --reuse <builder summary>` once per touched repo                                                                                                                                               |
| Large, a rewrite, or anything shared (auth, session, `api-client.js`, config, guard, schemas, modules many roots use, reusable workflows, CI) | Affected tests and their dependants                                                                               | `--full` per touched repo, plus dependants in other repos (contract callers)                                                                                                                                                                                                                     | `--full` per touched and dependent repo, journey tests for affected journeys, then CI                                                                                                                  |

Affected tests:

| Stack                                 | Command                                                                                                          |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Vitest (frontend, backend, workflows) | `npx vitest related --run <changed files>` or `npx vitest run <test paths>` (Windows: set `$env:TZ='UTC'` first) |
| `node --test` (agents)                | `node --test <test files>`                                                                                       |
| Terraform                             | `terraform -chdir=<changed module or root> test` (`-filter=tests/<file>.tftest.hcl` for one file)                |
| Journey tests                         | the affected spec only (`aip-test-journey`)                                                                      |

- After a review finding is fixed, run its regression or previously failing test and the other affected tests; report evidence per finding. Do not repeat the whole review or suite just to change the verdict (`aip-run-control`).
- Before the initial build handover and before shipping, satisfy the applicable local scope above for the final changes; required CI gates must pass before merge. Returning a review fix pass needs the affected tests, not another full gate. A prior full run on a different tree is not reusable as a passing gate; run any required missing local gates once for the final tree before shipping.
- Batch affected test selectors where the runner permits it; capture long output and inspect the failing section rather than repeatedly reading full logs.
- Before repeating a passing quick gate, use its summary with `--reuse` only when the tree and base still match; a mismatch, missing evidence or a failed run must run the gate again.
- Small changes still meet changed-file coverage: add `--coverage` to the affected run and read the changed files' lines.
- Do not run untouched repos, or suites for code the change cannot reach.
- A lockfile-only bump across several repos is one builder call per owner (Developer for the app repos, Platform Engineer for infra and workflows), repo by repo, each PR opened as soon as its checks pass. Tests that need another platform (bash and jq on Windows) are left to CI, not proven on a second checkout.
- When unsure whether something is shared, search for its usages; if callers are outside the module, treat it as shared.
- Report the scope you ran and why in the evidence line ("affected tests: 2 files, 14 passed; isolated change").

## Rules

- Never weaken a gate to pass: no disabled rules, skipped tests, lowered thresholds or `--no-verify`.
- Fix the cause and run the affected tests; satisfy the change-size scope above before the initial build handover and before shipping.
- Discovery docs: the script runs `lint` and `test`, and `test` there is only the site build (under a minute), so no coverage is required. It has no required unit or browser tests (its rules, 3 November 2026): never run `npm run check`, `test:site` or `test:browser`, and never add or update its tests.
- Journey tests need a running frontend, so the script reports them as skipped; see `aip-test-journey`. Accessibility scans: `aip-accessibility`.
