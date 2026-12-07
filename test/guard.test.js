import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  collectStrings,
  decide,
  guardHookCommand,
  readEvent,
  toOutput
} from '../scripts/aip-guard.mjs'

const guard = fileURLToPath(
  new URL('../scripts/aip-guard.mjs', import.meta.url)
)
const terminal = (command) => ({
  tool_name: 'run_in_terminal',
  tool_input: { command }
})
const edit = (filePath) => ({
  tool_name: 'replace_string_in_file',
  tool_input: { filePath, oldString: 'a', newString: 'b' }
})
const noPr = () => null
const prBy = (login, isBot, headRefName) => () => ({
  login,
  isBot,
  headRefName
})
const dependabotPr = prBy('app/dependabot', true, 'dependabot/npm_and_yarn/x')

test('reads Local and Copilot event shapes', () => {
  assert.deepEqual(readEvent({ tool_name: 'x', tool_input: { a: 1 } }), {
    tool: 'x',
    input: { a: 1 }
  })
  assert.deepEqual(
    readEvent({ toolName: 'bash', toolArgs: '{"command":"ls"}' }),
    { tool: 'bash', input: { command: 'ls' } }
  )
  assert.deepEqual(readEvent({ toolName: 'bash', toolArgs: 'not json' }), {
    tool: 'bash',
    input: { command: 'not json' }
  })
  assert.deepEqual(readEvent({}), { tool: '', input: {} })
})

test('collects nested commands and paths, including patch file headers', () => {
  const found = collectStrings({
    command: 'git status',
    replacements: [{ filePath: 'a.js' }, { filePath: 'b.js' }],
    input: '*** Begin Patch\n*** Update File: c.js\n*** End Patch'
  })
  assert.deepEqual(found.commands, ['git status'])
  assert.deepEqual(found.paths, ['a.js', 'b.js', 'c.js'])
})

for (const command of [
  'git commit -m "x" --no-verify',
  'git push --force origin main',
  'git push -f',
  'git push --force-with-lease',
  'git push origin +main',
  'git -C ../ai-platform-frontend push --force origin x',
  'git reset --hard HEAD~1',
  'git -C repo reset --hard',
  'terraform -chdir=platform apply',
  'terraform destroy -auto-approve',
  'terraform state rm module.x',
  'gh pr merge 12 --squash',
  "gh api graphql -f query='mutation{mergePullRequest(input:{})}'",
  'gh run rerun 123',
  'gh release create v1.0.0',
  'npm publish',
  'Get-Content .env',
  'cat ai-platform-backend-api/.env.local',
  'Set-Content ai-platform-tenants\\environments\\infradev\\cool-team.json "{}"'
]) {
  test(`denies: ${command}`, () => {
    assert.equal(decide(terminal(command), undefined, noPr).decision, 'deny')
  })
}

test('allows merging a Dependabot pull request', () => {
  for (const command of [
    'gh pr merge 12 --squash',
    'gh pr merge 12 --squash --delete-branch -R DEFRA/ai-platform-infra'
  ]) {
    assert.notEqual(
      decide(terminal(command), undefined, dependabotPr).decision,
      'deny',
      command
    )
  }
})

test('still denies merges that are not a plain Dependabot merge', () => {
  const cases = [
    ['gh pr merge 12 --squash', prBy('raz1981', false, 'feat/x')],
    ['gh pr merge 12 --squash', prBy('app/dependabot', true, 'feat/x')],
    ['gh pr merge 12 --squash', prBy('dependabot', false, 'dependabot/x')],
    ['gh pr merge 12 --squash', noPr],
    ['gh pr merge 12 --admin', dependabotPr],
    ['gh pr merge 12 --auto', dependabotPr],
    ['gh pr merge 12 --squash; gh pr merge 13', dependabotPr],
    ['gh pr merge $(echo 12)', dependabotPr],
    ['gh pr merge', dependabotPr]
  ]
  for (const [command, lookup] of cases) {
    assert.equal(
      decide(terminal(command), undefined, lookup).decision,
      'deny',
      command
    )
  }
})

for (const command of [
  'git push origin feature/x',
  'git -C C:\\repos\\ai-platform-frontend push origin feature/x',
  'git -c core.sshCommand=ssh push',
  'gh pr create --draft --title t',
  'gh workflow run apply.yml -R DEFRA/ai-platform-deployments -f environment=infradev',
  'gh api repos/DEFRA/x/actions/workflows/a.yml/dispatches -f ref=main',
  'az role assignment create --role Reader',
  'az keyvault secret set --name x',
  'rm -rf node_modules',
  'Remove-Item dist -Recurse -Force',
  'git clean -fd',
  'git branch -D old'
]) {
  test(`asks: ${command}`, () => {
    assert.equal(decide(terminal(command)).decision, 'ask')
  })
}

for (const command of [
  'git status',
  'git push --follow-tags --dry-run',
  'terraform -chdir=platform plan -out=apply.tfplan',
  'terraform fmt -check -recursive',
  'az group list',
  'cat .env.example',
  'node --env-file-if-exists=.env ./src',
  'Get-Content ai-platform-tenants/environments/infradev/cool-team.json',
  'npx vitest run --coverage'
]) {
  test(`allows: ${command}`, () => {
    const expected = command.startsWith('git push') ? 'ask' : null
    assert.equal(decide(terminal(command)).decision, expected)
  })
}

test('denies edits to machine-written state, for every role', () => {
  for (const role of [undefined, 'developer', 'docs']) {
    assert.equal(
      decide(
        edit('C:\\repos\\ai-platform-tenants\\environments\\infradev\\x.json'),
        role
      ).decision,
      'deny'
    )
    assert.equal(
      decide(
        edit(
          '/repos/ai-platform-deployments/environments/infradev/platform.json'
        ),
        role
      ).decision,
      'deny'
    )
  }
})

test('denies reading or writing .env files but allows examples', () => {
  assert.equal(
    decide({ tool_name: 'read_file', tool_input: { filePath: 'C:\\r\\.env' } })
      .decision,
    'deny'
  )
  assert.equal(
    decide({ toolName: 'view', toolArgs: { path: '/r/.env.local' } }).decision,
    'deny'
  )
  assert.equal(
    decide({
      tool_name: 'read_file',
      tool_input: { filePath: '/r/.env.local.example' }
    }).decision,
    null
  )
})

test('restricts edits by role', () => {
  const run =
    'C:\\repos\\ai-platform-agents\\.copilot-tracking\\runs\\2026-10-22-x\\review.md'
  const code = 'C:\\repos\\ai-platform-backend-api\\src\\routes\\teams.js'
  assert.equal(decide(edit(run), 'reviewer').decision, null)
  assert.equal(decide(edit(code), 'reviewer').decision, 'deny')
  assert.equal(decide(edit(code), 'releaser').decision, 'deny')
  assert.equal(
    decide(edit(run.replace('review.md', 'designs\\01-start.svg')), 'ux')
      .decision,
    null
  )
  assert.equal(decide(edit(code), 'ux').decision, 'deny')
  assert.equal(decide(edit(code), 'orchestrator').decision, 'deny')
  assert.equal(decide(edit(code), 'developer').decision, null)
  assert.equal(
    decide(edit('/r/ai-platform-frontend/docs/plans/remaining.md'), 'planner')
      .decision,
    'deny'
  )
  assert.equal(
    decide(
      edit('/r/ai-platform-discovery-docs/src/content/design-identity.md'),
      'planner'
    ).decision,
    null
  )
  assert.equal(decide(edit(code), 'planner').decision, 'deny')
  assert.equal(
    decide(edit('/r/ai-platform-frontend/README.md'), 'docs').decision,
    null
  )
  assert.equal(
    decide(edit('/r/ai-platform-discovery-docs/test/site.test.js'), 'docs')
      .decision,
    null
  )
  assert.equal(decide(edit(code), 'docs').decision, 'deny')
  assert.equal(
    decide(
      { tool_name: 'read_file', tool_input: { filePath: code } },
      'reviewer'
    ).decision,
    null
  )
})

test('lets every role use the memory tool', () => {
  const memory = {
    tool_name: 'memory',
    tool_input: {
      command: 'create',
      path: '/memories/repo/aip.md',
      file_text: '- note'
    }
  }
  for (const role of ['orchestrator', 'reviewer', 'releaser', 'docs']) {
    assert.equal(decide(memory, role).decision, null)
  }
})

test('asks before agent, hook or workspace settings are edited', () => {
  assert.equal(
    decide(edit('/r/ai-platform-agents/scripts/aip-guard.mjs'), 'developer')
      .decision,
    'ask'
  )
  assert.equal(
    decide(
      edit('/r/ai-platform-agents/.github/agents/aip-developer.agent.md'),
      'developer'
    ).decision,
    'ask'
  )
  assert.equal(
    decide(edit('/r/defra-ai-platform.code-workspace')).decision,
    'ask'
  )
})

test('scopes the Developer to app repos and the Platform Engineer to platform repos', () => {
  const app = '/r/ai-platform-frontend/src/server/routes/home/controller.js'
  const tf = '/r/ai-platform-infra/modules/naming/main.tf'
  assert.equal(decide(edit(app), 'developer').decision, null)
  assert.equal(decide(edit(tf), 'developer').decision, 'deny')
  assert.equal(decide(edit(tf), 'platform').decision, null)
  assert.equal(
    decide(edit('/r/ai-platform-workflows/scripts/apply.sh'), 'platform')
      .decision,
    null
  )
  assert.equal(decide(edit(app), 'platform').decision, 'deny')
  assert.equal(decide(edit('src/relative.js'), 'developer').decision, null)
  assert.equal(
    decide(
      edit('/r/ai-platform-tenants/environments/infradev/x.json'),
      'platform'
    ).decision,
    'deny'
  )
})

test('lets the Developer edit the gitops worker and the Platform Engineer edit tenants and deployments callers', () => {
  const worker = '/r/ai-platform-gitops-worker/src/reconcile.js'
  const tenantsCaller = '/r/ai-platform-tenants/.github/workflows/apply.yml'
  const deploymentsCaller =
    'C:\\repos\\ai-platform-deployments\\.github\\workflows\\apply.yml'
  assert.equal(decide(edit(worker), 'developer').decision, null)
  assert.equal(decide(edit(worker), 'platform').decision, 'deny')
  assert.equal(decide(edit(tenantsCaller), 'platform').decision, null)
  assert.equal(decide(edit(deploymentsCaller), 'platform').decision, null)
  assert.equal(decide(edit(tenantsCaller), 'developer').decision, 'deny')
  assert.equal(decide(edit(deploymentsCaller), 'developer').decision, 'deny')
  for (const role of ['orchestrator', 'reviewer', 'releaser', 'docs']) {
    assert.equal(decide(edit(worker), role).decision, 'deny')
    assert.equal(decide(edit(tenantsCaller), role).decision, 'deny')
  }
})

test('keeps machine-written state denied for the Platform Engineer in tenants and deployments', () => {
  for (const state of [
    '/r/ai-platform-tenants/environments/infradev/cool-team.json',
    '/r/ai-platform-deployments/environments/infradev/platform.json'
  ]) {
    assert.equal(decide(edit(state), 'platform').decision, 'deny')
  }
})

test('limits the Platform Engineer in tenants and deployments to caller workflows, CODEOWNERS and README', () => {
  for (const repo of ['ai-platform-tenants', 'ai-platform-deployments']) {
    for (const allowed of [
      `/r/${repo}/.github/workflows/apply.yml`,
      `/r/${repo}/.github/workflows/apply.yaml`,
      `/r/${repo}/.github/CODEOWNERS`,
      `/r/${repo}/CODEOWNERS`,
      `/r/${repo}/README.md`
    ]) {
      assert.equal(decide(edit(allowed), 'platform').decision, null, allowed)
    }
    for (const refused of [
      `/r/${repo}/package.json`,
      `/r/${repo}/src/apply.js`,
      `/r/${repo}/docs/notes.md`,
      `/r/${repo}/.github/workflows/scripts/run.sh`,
      `/r/${repo}/.github/workflows/../../src/apply.js`,
      `/r/${repo}/.github/dependabot.yml`
    ]) {
      assert.equal(decide(edit(refused), 'platform').decision, 'deny', refused)
    }
  }
})

test('denies writes to the tenants and deployments state directory itself, for every role', () => {
  for (const role of [undefined, 'developer', 'platform']) {
    for (const command of [
      'rm -rf /r/ai-platform-tenants/environments',
      'Remove-Item -Recurse C:\\r\\ai-platform-deployments\\environments',
      'rm -rf "/r/ai-platform-deployments/environments"'
    ]) {
      assert.equal(decide(terminal(command), role).decision, 'deny', command)
    }
    assert.equal(
      decide(edit('/r/ai-platform-tenants/environments'), role).decision,
      'deny'
    )
  }
  assert.equal(
    decide(edit('/r/ai-platform-tenants/environments-notes.md')).decision,
    null
  )
})

test('denies moving relative tenant and deployment state sources', () => {
  for (const repo of ['ai-platform-tenants', 'ai-platform-deployments']) {
    for (const command of [
      'mv environments/infradev/state.json README.md',
      'Move-Item environments/infradev/state.json README.md'
    ]) {
      assert.equal(
        decide({ ...terminal(command), cwd: `/r/${repo}` }, 'platform')
          .decision,
        'deny',
        `${repo}: ${command}`
      )
    }
  }
})

test('denies MCP pull request merges and asks before MCP repository writes', () => {
  assert.equal(
    decide({
      tool_name: 'mcp_github_merge_pull_request',
      tool_input: { pullNumber: 1 }
    }).decision,
    'deny'
  )
  assert.equal(
    decide({ toolName: 'github/create_pull_request', toolArgs: { title: 't' } })
      .decision,
    'ask'
  )
  assert.equal(
    decide({ tool_name: 'mcp_github_push_files', tool_input: { branch: 'x' } })
      .decision,
    'ask'
  )
  assert.equal(
    decide(
      {
        tool_name: 'mcp_github_create_or_update_file',
        tool_input: { path: 'src/a.js' }
      },
      'reviewer'
    ).decision,
    'deny'
  )
  assert.equal(
    decide({ tool_name: 'mcp_github_list_pull_requests', tool_input: {} })
      .decision,
    null
  )
})

test('a deny wins over an ask in the same call', () => {
  assert.equal(
    decide(terminal('git push --force && gh pr create')).decision,
    'deny'
  )
})

test('output carries both harness shapes', () => {
  assert.deepEqual(toOutput({ decision: null }), {})
  const out = toOutput({ decision: 'deny', reason: 'r' })
  assert.equal(out.permissionDecision, 'deny')
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny')
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse')
})

test('the hook command finds the guard from any working directory and denies when it cannot', () => {
  const repo = fileURLToPath(new URL('..', import.meta.url))
  const run = (cwd, role) =>
    spawnSync(guardHookCommand(role), {
      cwd,
      shell: true,
      input: JSON.stringify(edit('/r/ai-platform-backend-api/src/a.js')),
      encoding: 'utf8'
    })

  // The repository root, the folder above it (a multi-root workspace) and the agents folder.
  for (const cwd of [
    repo,
    dirname(repo.replace(/[\\/]$/, '')),
    join(repo, '.github', 'agents')
  ]) {
    const denied = run(cwd, 'reviewer')
    assert.equal(denied.status, 2, `${cwd}: ${denied.stderr}`)
    assert.match(denied.stderr, /may not edit/)
    assert.equal(run(cwd).status, 0, cwd)
  }

  const missing = run(mkdtempSync(join(tmpdir(), 'aip-noguard-')))
  assert.equal(missing.status, 2)
  assert.match(missing.stderr, /not found above/)
  assert.equal(JSON.parse(missing.stdout).permissionDecision, 'deny')
})

test('the hook command blocks when the guard crashes or is killed', () => {
  for (const body of ['process.exit(1)', 'process.kill(process.pid)']) {
    const cwd = mkdtempSync(join(tmpdir(), 'aip-badguard-'))
    mkdirSync(join(cwd, 'ai-platform-agents', 'scripts'), { recursive: true })
    writeFileSync(
      join(cwd, 'ai-platform-agents', 'scripts', 'aip-guard.mjs'),
      body
    )
    const result = spawnSync(guardHookCommand(), {
      cwd,
      shell: true,
      input: '{}',
      encoding: 'utf8'
    })
    assert.equal(result.status, 2, body)
  }
})

test('CLI exits 2 with a reason on deny, 0 otherwise, and tolerates bad input', () => {
  const deny = spawnSync(process.execPath, [guard], {
    input: JSON.stringify(terminal('gh pr merge 1 --admin')),
    encoding: 'utf8'
  })
  assert.equal(deny.status, 2)
  assert.match(deny.stderr, /Never merge/)
  assert.equal(JSON.parse(deny.stdout).permissionDecision, 'deny')

  const role = spawnSync(process.execPath, [guard, '--role', 'reviewer'], {
    input: JSON.stringify(edit('/r/ai-platform-backend-api/src/a.js')),
    encoding: 'utf8'
  })
  assert.equal(role.status, 2)

  const allow = spawnSync(process.execPath, [guard], {
    input: JSON.stringify(terminal('git status')),
    encoding: 'utf8'
  })
  assert.equal(allow.status, 0)
  assert.equal(allow.stdout, '{}')

  const bad = spawnSync(process.execPath, [guard], {
    input: 'not json',
    encoding: 'utf8'
  })
  assert.equal(bad.status, 0)
  assert.equal(bad.stdout, '{}')
})

test('handles quoted git -C paths containing spaces', () => {
  const repo = '"/r/work space/ai-platform-frontend"'
  assert.equal(
    decide(terminal(`git -C ${repo} push --force origin main`)).decision,
    'deny'
  )
  assert.equal(
    decide(terminal(`git -C ${repo} push origin main`)).decision,
    'ask'
  )
  assert.equal(decide(terminal(`git -C ${repo} reset --hard`)).decision, 'deny')
  assert.equal(
    decide(terminal(`git -c 'a b=c' push -f origin main`)).decision,
    'deny'
  )
})

test('checks patch rename destinations', () => {
  const patch = (to) => ({
    tool_name: 'apply_patch',
    tool_input: {
      input: `*** Begin Patch\n*** Update File: /r/ai-platform-agents/.copilot-tracking/runs/x/log.md\n*** Move to: ${to}\n*** End Patch`
    }
  })
  assert.equal(
    decide(patch('/r/ai-platform-backend-api/src/a.js'), 'reviewer').decision,
    'deny'
  )
  assert.equal(
    decide(
      patch('/r/ai-platform-tenants/environments/infradev/x.json'),
      'developer'
    ).decision,
    'deny'
  )
})

test('resolves relative paths and dot segments before authorising', () => {
  assert.equal(
    decide(
      {
        ...edit('environments/infradev/x.json'),
        cwd: '/r/ai-platform-tenants'
      },
      'platform'
    ).decision,
    'deny'
  )
  assert.equal(
    decide(
      edit('/r/ai-platform-frontend/../ai-platform-infra/main.tf'),
      'developer'
    ).decision,
    'deny'
  )
  assert.equal(
    decide({ ...edit('src/a.js'), cwd: '/r/ai-platform-frontend' }, 'developer')
      .decision,
    null
  )
})

test('applies role edit boundaries to terminal writes', () => {
  const code = '/r/ai-platform-backend-api/src/a.js'
  assert.equal(
    decide(terminal(`printf x > ${code}`), 'reviewer').decision,
    'deny'
  )
  assert.equal(
    decide(terminal(`echo x | tee -a ${code}`), 'releaser').decision,
    'deny'
  )
  assert.equal(
    decide(terminal(`Set-Content -Path ${code} -Value x`), 'reviewer').decision,
    'deny'
  )
  assert.equal(
    decide(terminal(`sed -i s/a/b/ ${code}`), 'reviewer').decision,
    'deny'
  )
  assert.equal(
    decide(terminal(`cp a.txt ${code}`), 'reviewer').decision,
    'deny'
  )
  assert.equal(
    decide(
      terminal(
        `npm test > /r/ai-platform-agents/.copilot-tracking/runs/x/log.md 2>&1`
      ),
      'reviewer'
    ).decision,
    null
  )
  assert.equal(
    decide(terminal('npm test > /tmp/out.txt 2>/dev/null'), 'reviewer')
      .decision,
    null
  )
  assert.equal(
    decide(terminal(`printf x > ${code}`), 'developer').decision,
    null
  )
  assert.equal(
    decide(
      terminal('printf x > /r/ai-platform-agents/scripts/aip-guard.mjs'),
      'developer'
    ).decision,
    'ask'
  )
})

const BACKEND = '/r/ai-platform-backend-api/src/a.js'
const powerShell = (command) => ({
  toolName: 'powershell',
  toolArgs: { command }
})

test('allows an unquoted PowerShell null redirect without allowing writes to files', () => {
  const inRepo = (command) => ({
    ...powerShell(command),
    cwd: '/r/ai-platform-backend-api'
  })
  const command = 'npm audit 2>$null'
  assert.equal(decide(inRepo(command), 'reviewer').decision, null)
  assert.equal(
    decide(inRepo("npm audit 2>'$null'"), 'reviewer').decision,
    'deny'
  )
  assert.equal(
    decide(inRepo(`npm audit 2>$null; echo x > ${BACKEND}`), 'reviewer')
      .decision,
    'deny'
  )
  assert.equal(
    decide(
      { ...terminal(command), cwd: '/r/ai-platform-backend-api' },
      'reviewer'
    ).decision,
    'deny'
  )
  assert.equal(
    decide(inRepo("bash -c 'echo x >$null'"), 'reviewer').decision,
    'deny'
  )
})

test('checks the explicit path of a simple PowerShell directory creation', () => {
  const run = '/r/ai-platform-agents/.copilot-tracking/runs/x'
  assert.equal(
    decide(
      powerShell(`New-Item -ItemType Directory -Path "${run}" -Force`),
      'reviewer'
    ).decision,
    null
  )
  for (const command of [
    `New-Item -ItemType Directory -Path "${BACKEND}" -Force`,
    `New-Item -ItemType Directory -Path "${run}" -Name "../../src"`,
    `New-Item -ItemType Directory -Path "${run}",${BACKEND}`,
    'New-Item -ItemType Directory -Path $target'
  ]) {
    assert.equal(
      decide(powerShell(command), 'reviewer').decision,
      'deny',
      command
    )
  }
  assert.equal(
    decide(
      terminal(`New-Item -ItemType Directory -Path "${run}" -Force`),
      'reviewer'
    ).decision,
    'deny'
  )
})

test('checks the path of a simple encoded PowerShell content write', () => {
  const run = '/r/ai-platform-agents/.copilot-tracking/runs/x/log.md'
  assert.equal(
    decide(
      powerShell(`Set-Content -Encoding UTF8 -Path "${run}" -Value 'done'`),
      'reviewer'
    ).decision,
    null
  )
  for (const command of [
    `Set-Content -Encoding UTF8 -Path "${BACKEND}" -Value 'done'`,
    `Set-Content -Encoding UTF8 -Path "${run}" -Value 'done' -PassThru`,
    `Set-Content -Encoding UTF8 -Path "${run}" -Value "$(touch ${BACKEND})"`
  ]) {
    assert.equal(
      decide(powerShell(command), 'reviewer').decision,
      'deny',
      command
    )
  }
})

test('does not read text inside commit and PR messages as file writes', () => {
  const messages = [
    'git -C /r/ai-platform-discovery-docs commit -m "docs: token -> check"',
    'git commit -m "docs: a > b" -m "rm stale files"',
    "git commit --message='feat: x >= y'",
    'git commit -m "docs: tee out" -m "cp a b"',
    'gh pr create --title "docs: a -> b" --body "mv x > y"'
  ]
  for (const command of messages) {
    for (const role of ['releaser', 'reviewer', 'orchestrator']) {
      const { decision } = decide(terminal(command), role)
      assert.notEqual(decision, 'deny', `${role}: ${command}`)
    }
  }
  assert.equal(
    decide(terminal('git commit -m "x" > /r/src/a.js'), 'releaser').decision,
    'deny'
  )
})

const notDenied = (command, roles = ['releaser', 'reviewer']) => {
  for (const role of roles) {
    const { decision } = decide(terminal(command), role)
    assert.notEqual(decision, 'deny', `${role}: ${command}`)
  }
}
const denied = (command, role = 'reviewer') =>
  assert.equal(decide(terminal(command), role).decision, 'deny', command)

test('still checks command substitutions inside quoted messages', () => {
  const target = '/r/ai-platform-backend-api/src/a.js'
  denied(`git commit -m "$(printf x > ${target})"`)
  denied(`git commit -m "ok" -m "\`printf x > ${target}\`"`)
  denied(`gh pr create --body "$(printf x > ${target})"`)
  notDenied('git commit -m "docs: a > b" -m "uses cost $5 -> $6"')
})

test('strips messages only from the recognised commit or PR command', () => {
  const target = '/r/ai-platform-backend-api/src/a.js'
  denied(`git commit -m "ok" && touch -m "${target}"`)
  denied(`git commit -m "ok"; cp -t "${target}"`)
  denied(`git commit -m "ok" | tee -a "${target}"`)
  notDenied('git commit -m "docs: a > b" && git status 2>&1')
  notDenied('git add . && git commit -m "docs: a -> b"')
  notDenied('GIT_AUTHOR_NAME=x git commit -m "docs: a -> b"')
  notDenied('git commit 2>&1 -m "docs: a -> b"')
  notDenied('(git commit -m "docs: a -> b") && echo "$(date)"')
  notDenied('git commit -m "a;b && c > d" -m "x"')
})

test('keeps command boundaries inside parenthesised groups', () => {
  const target = '/r/ai-platform-backend-api/src/a.js'
  denied(`(git commit -m "ok"; touch -m "${target}")`)
  denied(`(git commit -m "ok" && cp -t "${target}")`)
  denied(`echo $(git commit -m "ok"; touch -m "${target}")`)
  notDenied('(git commit -m "docs: a -> b"; git status 2>&1)')
})

test('blanks messages only in the command own arguments, not in substitutions', () => {
  const target = '/r/ai-platform-backend-api/src/a.js'
  denied(`git commit -m "ok" $(touch -m "${target}")`)
  denied(`git commit -m "ok" \`touch -m "${target}"\``)
  denied(`gh pr create --title "ok" --body "x" $(touch -m "${target}")`)
  notDenied('git commit -m "docs: a -> b" $(git rev-parse HEAD)')
})

test('treats substitution markers in single quotes as literal text', () => {
  notDenied("git commit -m 'docs: $(date) -> timestamp'")
  notDenied("git commit -m 'docs: `date` -> timestamp'")
  notDenied("gh pr create --body 'run $(date) > out'")
  denied('git commit -m "docs: $(date) -> timestamp"')
  denied('git commit -m "docs: `date` -> timestamp"')
})

test('recognises git prefixes with quoted operands and git.exe', () => {
  notDenied(
    'git -C "/r/work space/ai-platform-frontend" commit -m "docs: a > b"'
  )
  notDenied("git -c 'a b=c' commit -m 'docs: a -> b'")
  notDenied('git.exe commit -m "docs: a -> b"')
})

test('accepts attached short message values', () => {
  notDenied('git commit -m"docs: a -> b"')
  notDenied("git commit -m'docs: a -> b'")
  notDenied('gh pr create -t"docs: a -> b" -b"mv x > y"')
  denied('git commit -m"x" > /r/ai-platform-backend-api/src/a.js')
})

test('parses quoting before backslashes become path separators', () => {
  notDenied(String.raw`git commit -m 'docs: a > b' -m "say \"hi\""`)
  notDenied(
    String.raw`git commit -m "ok" -m 'a > b' > C:\r\ai-platform-agents\.copilot-tracking\runs\x\log.md`
  )
  denied(String.raw`git commit -m "ok" > C:\r\ai-platform-backend-api\src\a.js`)
})

test('keeps a double-quoted value visible when a backslash-escaped quote makes the quoting ambiguous', () => {
  // PowerShell ends the value at the first inner quote; bash does not. Fail closed.
  denied(
    String.raw`git commit -m "ok\"; Set-Content -Path ${BACKEND} -Value x; #"`
  )
  denied(String.raw`git commit -m "docs: \"a > b\""`)
  denied(String.raw`git commit -m 'a > b' -m "say \"x -> y\""`)
  denied(`git commit -m "ok" -m "unterminated > ${BACKEND}`)
  notDenied('git commit -m "docs: a << b"')
})

test('keeps heredoc bodies visible to the write check', () => {
  denied(`cat <<EOF\ngit commit -m '$(printf x > ${BACKEND})'\nEOF`)
  denied(`cat <<-EOF\ngit commit -m '$(printf x > ${BACKEND})'\nEOF`)
  denied(`cat <<'EOF'\ngit commit -m 'x'; touch -m "${BACKEND}"\nEOF`)
  denied(`git commit -F - <<EOF > ${BACKEND}\ndocs: a\nEOF`)
  notDenied('git commit -m "docs: a -> b" <<< "x"')
})

test('recognises comments before processing escapes', () => {
  denied(`git commit -m "ok" # note \\\ntouch -m "${BACKEND}"`)
  denied(`echo hi # note \\\ntouch -m "${BACKEND}"`)
  denied(`git commit -m "ok" ;# note \\\ntouch -m "${BACKEND}"`)
  notDenied('git commit -m "docs: a -> b" # don\'t')
  notDenied('git commit -m "docs: a -> b # c" -m "x"')
  notDenied('git commit -m "docs: a -> b" -m ab#c')
})

test('checks every operand of touch, rm and mkdir, and ignores stray quote tokens', () => {
  denied(`touch ${BACKEND} $(git commit -m "ok")`)
  denied(`rm ${BACKEND} /tmp/x`)
  denied(`mkdir ${BACKEND} /tmp/x`)
  denied(`echo "$(touch -m "${BACKEND}")"`)
  denied(`echo "$(rm "${BACKEND}")"`)
  notDenied('touch /tmp/a /tmp/b')
})

// Adversarial commands from every review round; each must deny for the reviewer role.
const ADVERSARIAL = [
  `git commit -m "$(printf x > ${BACKEND})"`,
  `git commit -m "ok" -m "\`printf x > ${BACKEND}\`"`,
  `git commit -m "ok" && touch -m "${BACKEND}"`,
  `git commit -m "ok" | tee -a "${BACKEND}"`,
  `(git commit -m "ok"; touch -m "${BACKEND}")`,
  `echo $(git commit -m "ok"; touch -m "${BACKEND}")`,
  `git commit -m "ok" $(touch -m "${BACKEND}")`,
  `git commit -m "docs: $(date) -> t" > ${BACKEND}`,
  `git commit -m"x" > ${BACKEND}`,
  String.raw`git commit -m "ok" > C:\r\ai-platform-backend-api\src\a.js`,
  String.raw`git commit -m "ok\"; Set-Content -Path ${BACKEND} -Value x; #"`,
  String.raw`git commit -m "ok\"; touch -m ${BACKEND}; #"`,
  `cat <<EOF\ngit commit -m '$(printf x > ${BACKEND})'\nEOF`,
  `git commit -m "ok" # c \\\ntouch -m "${BACKEND}"`,
  `touch ${BACKEND} $(git commit -m "ok")`,
  `echo "$(touch -m "${BACKEND}")"`
]

test('denies every adversarial command in the table', () => {
  for (const command of ADVERSARIAL) denied(command)
})

test('treats MCP push_files as an edit restricted by role', () => {
  const push = {
    tool_name: 'mcp_github_push_files',
    tool_input: { files: [{ path: 'src/a.js', content: 'b' }] }
  }
  assert.equal(decide(push, 'reviewer').decision, 'deny')
})
