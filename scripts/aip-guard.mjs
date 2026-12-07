#!/usr/bin/env node
// PreToolUse guard for the AIP agents. Reads one hook event on stdin (Local or Copilot harness shape)
// and denies, or asks the user to confirm, unsafe commands and out-of-role edits.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const TF = String.raw`\bterraform(?:\.exe)?\s+(?:-\S+\s+)*`
// `git -C <path> push` and `git -c k=v push` must not slip past the push rules.
const GIT = String.raw`\bgit(?:\.exe)?(?:\s+-[cC]\s+(?:"[^"]*"|'[^']*'|\S+))*\s+`
const git = (rest, flags) => new RegExp(`${GIT}${rest}`, flags)

const MERGE_CLI = /\bgh\s+pr\s+merge\b/
// One `gh pr merge <number>` with only merge-method, branch-delete and repository options. `--admin`,
// `--auto`, chaining and substitutions do not match, so they stay denied.
const SIMPLE_MERGE =
  /^\s*gh\s+pr\s+merge\s+(\d+)((?:\s+(?:--squash|--merge|--rebase|--delete-branch|-[dmrs]|(?:-R|--repo)[\s=]+[\w.-]+\/[\w.-]+))*)\s*$/
const MERGE_REPO = /(?:-R|--repo)[\s=]+([\w.-]+\/[\w.-]+)/
const DEPENDABOT_LOGIN = /^(app\/)?dependabot(\[bot\])?$/

/**
 * Looks up who opened a pull request and from which branch, with the GitHub CLI.
 * @param {string} number Pull request number.
 * @param {string | undefined} repo `owner/name`, or undefined for the working directory's repository.
 * @param {string | undefined} cwd Working directory of the command.
 * @returns {{ login: string, isBot: boolean, headRefName: string } | null} Null when GitHub cannot say.
 */
export function ghPrAuthor(number, repo, cwd) {
  const args = ['pr', 'view', number, '--json', 'author,headRefName']
  if (repo) args.push('-R', repo)
  const run = spawnSync('gh', args, {
    cwd,
    encoding: 'utf8',
    timeout: 6000
  })
  if (run.status !== 0) return null
  try {
    const pr = JSON.parse(run.stdout)
    return {
      login: String(pr.author?.login ?? ''),
      isBot: pr.author?.is_bot === true,
      headRefName: String(pr.headRefName ?? '')
    }
  } catch {
    return null
  }
}

// Merging is allowed only for a pull request Dependabot opened on its own branch. Anything unclear is a deny.
function isDependabotMerge(command, cwd, lookupPrAuthor) {
  const match = SIMPLE_MERGE.exec(command)
  if (!match) return false
  const repo = MERGE_REPO.exec(match[2])?.[1]
  const pr = lookupPrAuthor(match[1], repo, cwd)
  return Boolean(
    pr &&
    pr.isBot &&
    DEPENDABOT_LOGIN.test(pr.login) &&
    pr.headRefName.startsWith('dependabot/')
  )
}

const DENY_COMMANDS = [
  [/--no-verify\b/, 'Never skip hooks with --no-verify.'],
  [
    git(
      String.raw`push\b[^\n]*(\s--force\b|\s--force-with-lease\b|\s-f\b|\s\+\S)`
    ),
    'Force push is not allowed; ask the user to do it by hand if truly needed.'
  ],
  [
    git(String.raw`reset\s+--hard\b`),
    'git reset --hard discards work; ask the user to run it.'
  ],
  [
    new RegExp(`${TF}(apply|destroy|import|taint|untaint|force-unlock)\\b`),
    'Terraform is applied only by the GitOps pipelines, never by hand.'
  ],
  [
    new RegExp(`${TF}state\\s+(rm|mv|push|replace-provider)\\b`),
    'Terraform state changes only through the pipelines.'
  ],
  [
    MERGE_CLI,
    'Never merge your own pull request; only Dependabot pull requests may be merged.'
  ],
  [/\bmergePullRequest\b/, 'Never merge your own pull request.'],
  [
    /\bgh\s+run\s+rerun\b/,
    'Retry a failed run with a fresh dispatch, never a re-run.'
  ],
  [
    /\bgh\s+release\s+(create|delete|edit|upload)\b/,
    'release-please owns releases.'
  ],
  [
    /\bgh\s+repo\s+(delete|edit|rename|archive)\b/,
    'Repository settings change by script and review, not by an agent.'
  ],
  [/\bnpm\s+publish\b/, 'Publishing packages is not part of this flow.']
]

const ASK_COMMANDS = [
  [git(String.raw`push\b`), 'Gate G2: confirm this push with the user.'],
  [/\bgh\s+pr\s+create\b/, 'Gate G2: confirm opening this pull request.'],
  [/\bgh\s+workflow\s+run\b/, 'Gate G3: confirm this workflow dispatch.'],
  [
    /\bgh\s+api\b[^\n]*\/dispatches\b/,
    'Gate G3: confirm this workflow dispatch.'
  ],
  [
    /\baz\s[^\n|;&]*\s(create|delete|update|set|add|remove|purge|assign|start|stop|restart|import|deploy)\b/,
    'Azure changes happen through IaC; confirm this write with the user.'
  ],
  [
    /\brm\s+-[a-z]*(rf|fr)[a-z]*\b/i,
    'Recursive delete: confirm with the user.'
  ],
  [
    /\bRemove-Item\b[^\n]*-Recurse\b/i,
    'Recursive delete: confirm with the user.'
  ],
  [
    git(String.raw`clean\s+-[a-z]*f`),
    'git clean deletes untracked files: confirm with the user.'
  ],
  [git(String.raw`branch\s+-D\b`), 'Deleting a branch: confirm with the user.']
]

const DENY_TOOLS = [
  [
    /merge.?pull.?request|pull.?request.?merge|merge.?pr\b/i,
    'Never merge your own pull request.'
  ]
]
const ASK_TOOLS = [
  [
    /create.?pull.?request|push.?files|create.?or.?update.?file|delete.?file|create.?branch|update.?pull.?request.?branch/i,
    'Gate G2: confirm this repository write with the user.'
  ]
]

const STATE_PATH = /ai-platform-(tenants|deployments)\/environments(?![\w.-])/
const STATE_WRITE =
  /(set-content|add-content|out-file|new-item|copy-item|move-item|remove-item|\bcp\b|\bmv\b|\brm\b|sed\s+-i|>)/i
const GUARD_PATH =
  /\/scripts\/aip-guard\.mjs$|\/ai-platform-agents\/\.github\/(agents|hooks)\/|\.code-workspace$|\/\.vscode\/settings\.json$/
const STATE_REASON =
  'Tenants and deployments state is machine-written; never edit it by hand.'
const ENV_REASON = 'Do not read or write .env files; they may hold secrets.'

const RUN = /\/\.copilot-tracking\//
const ANY_REPO = /\/ai-platform-[a-z-]+\//
// Tenants and deployments are machine-written; the Platform Engineer may edit only their caller workflows, CODEOWNERS and README.
const CALLER_FILES =
  /\/ai-platform-(tenants|deployments)\/(\.github\/workflows\/[^/]+\.ya?ml|(\.github\/)?codeowners|readme\.md)$/
// A path naming no ai-platform repo (relative) is allowed for roles with `anyOtherPath`.
const ROLE_EDIT = {
  orchestrator: { allow: [] },
  reviewer: { allow: [RUN] },
  releaser: { allow: [RUN] },
  ux: { allow: [RUN] },
  planner: { allow: [RUN, /\/ai-platform-discovery-docs\//] },
  docs: { allow: [RUN, /\.md$/, /\/docs\//, /\/ai-platform-discovery-docs\//] },
  developer: {
    allow: [
      RUN,
      /\/ai-platform-(frontend|backend-api|journey-tests|agents|gitops-worker)\//
    ],
    anyOtherPath: true
  },
  platform: {
    allow: [
      RUN,
      /\/ai-platform-(infra|workflows|environments)\//,
      CALLER_FILES
    ],
    anyOtherPath: true
  }
}

function roleMayEdit(role, path) {
  const rules = ROLE_EDIT[role]
  if (!rules) return true
  if (rules.allow.some((rule) => rule.test(path))) return true
  return Boolean(rules.anyOtherPath) && !ANY_REPO.test(path)
}

/**
 * Normalises a Local (`tool_name`, `tool_input`) or Copilot (`toolName`, `toolArgs`) PreToolUse event.
 * @param {object} event Parsed hook payload.
 * @returns {{ tool: string, input: object }}
 */
export function readEvent(event) {
  const tool = String(event?.tool_name ?? event?.toolName ?? '')
  let input = event?.tool_input ?? event?.toolArgs ?? {}
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input)
    } catch {
      input = { command: input }
    }
  }
  return { tool, input: input ?? {} }
}

/**
 * Collects command strings and file paths from tool arguments, at any depth.
 * @param {unknown} input Tool arguments.
 * @returns {{ commands: string[], paths: string[] }}
 */
export function collectStrings(input) {
  const commands = []
  const paths = []
  const walk = (value, key = '') => {
    if (typeof value === 'string') {
      if (/^(command|cmd|script)$/i.test(key)) commands.push(value)
      if (/(path|file|uri|dir)s?$/i.test(key)) paths.push(value)
      if (/^(input|patch)$/i.test(key)) {
        for (const match of value.matchAll(
          /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm
        )) {
          paths.push(match[1].trim())
        }
      }
      return
    }
    if (Array.isArray(value)) {
      value.forEach((item) => walk(item, key))
      return
    }
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, k)
    }
  }
  walk(input)
  return { commands, paths }
}

function normalisePath(path, cwd) {
  let forward = path.replace(/^file:\/+/i, '').replace(/\\/g, '/')
  const absolute = /^([a-z]:)?\//i.test(forward) || /^[a-z]:/i.test(forward)
  if (!absolute && cwd) {
    forward = `${cwd.replace(/\\/g, '/')}/${forward}`
  }
  const collapsed = posix.normalize(`/${forward.replace(/^\/+/, '')}`)
  return collapsed.toLowerCase()
}

function isSecretEnvFile(path) {
  const name = normalisePath(path).split('/').pop()
  return /^\.env(\.[\w.-]+)?$/.test(name) && !name.endsWith('.example')
}

function mentionsSecretEnv(command) {
  return command
    .split(/[\s'"`|;&<>()]+/)
    .filter(Boolean)
    .some((token) => isSecretEnvFile(token))
}

function classify(tool) {
  const name = tool.toLowerCase()
  if (/terminal|bash|powershell|shell|exec|command/.test(name))
    return 'terminal'
  if (/read|view|open|get_file|cat/.test(name)) return 'read'
  if (
    /push.?files|create|edit|replace|write|insert|patch|delete|rename|move|mkdir|directory/.test(
      name
    )
  )
    return 'edit'
  return 'other'
}

const SAFE_WRITE_TARGET =
  /^(\/dev\/(null|stdout|stderr)|\/tmp\/|\/var\/tmp\/|\/appdata\/local\/temp\/|\/windows\/temp\/|\/?nul$|\/?\$null$)/i

const unquote = (token) => token.replace(/^['"]|['"]$/g, '')

/**
 * Finds files a shell command writes to: redirections, tee, copy/move/set-content style commands and sed -i.
 * @param {string} command Command text.
 * @param {boolean} [powerShell] Whether the command runs in PowerShell.
 * @returns {string[]}
 */
export function writeTargets(command, powerShell = false) {
  const targets = []
  const token = String.raw`("[^"]+"|'[^']+'|[^\s;&|<>()]+)`
  const simplePowerShell = powerShell && !/['"`\r\n;|&()]/.test(command)
  for (const m of command.matchAll(
    new RegExp(String.raw`(?<![<>&\d])\d?>>?\s*${token}`, 'g')
  )) {
    if (
      !m[1].startsWith('&') &&
      !(simplePowerShell && m[1].toLowerCase() === '$null')
    )
      targets.push(unquote(m[1]))
  }
  for (const m of command.matchAll(
    new RegExp(String.raw`\btee\s+(?:-\S+\s+)*${token}`, 'gi')
  )) {
    targets.push(unquote(m[1]))
  }
  const named = String.raw`(?:set-content|add-content|out-file|new-item|clear-content)\b[^\n;|&]*?(?:-(?:file)?path\s+|-literalpath\s+)?${token}`
  const simpleDirectory = new RegExp(
    String.raw`^new-item\s+-itemtype\s+directory\s+-(?:literal)?path\s+${token}(?:\s+-force)?\s*(?=$|[;|&\n])`,
    'i'
  )
  const simpleContent = new RegExp(
    String.raw`^set-content\s+-encoding\s+(?:utf8|utf8nobom|ascii|unicode)\s+-(?:literal)?path\s+${token}\s+-value\s+${token}\s*(?=$|[;|&\n])`,
    'i'
  )
  for (const m of command.matchAll(new RegExp(named, 'gi'))) {
    const rest = command.slice(m.index)
    const simple = powerShell
      ? (simpleDirectory.exec(rest) ?? simpleContent.exec(rest))
      : null
    const path = simple && unquote(simple[1])
    const literal = simple && !/[$@`\r\n]/.test(simple[2] ?? '')
    targets.push(
      path && literal && !/[$@`*?,\r\n]/.test(path) ? path : unquote(m[1])
    )
  }
  for (const m of command.matchAll(
    new RegExp(
      String.raw`\b(?:cp|mv|copy-item|move-item|install|touch|mkdir|rm|remove-item)\b([^\n;|&]*)`,
      'gi'
    )
  )) {
    const args = m[1].match(new RegExp(token, 'g')) ?? []
    // A stray quote left by a substitution (`$(...)"`) is not an operand.
    const operands = args.map(unquote).filter((a) => a && !a.startsWith('-'))
    // cp and install write only the destination; every other command here writes each operand.
    if (/^(cp|copy-item|install)\b/i.test(m[0])) {
      if (operands.length) targets.push(operands.at(-1))
    } else {
      targets.push(...operands)
    }
  }
  for (const m of command.matchAll(
    new RegExp(
      String.raw`\bsed\s+(?:-\S+\s+)*-i\S*\s+(?:-e\s+)?${token}\s+${token}`,
      'g'
    )
  )) {
    targets.push(unquote(m[2]))
  }
  return targets
}

// Message text (`-m "a -> b"`, `--body "rm x"`) is prose, not a redirection or file operand.
// It applies only to the own arguments of a recognised git commit or gh pr segment.
const MESSAGE_CMD = new RegExp(
  String.raw`^[\s(]*(?:\w+=\S*\s+)*(?:${GIT}commit|gh\s+pr\s+(?:create|edit|comment))\b`
)
// Long options need a separator; short ones may be attached (`-m"text"`).
const MESSAGE_OPTION =
  /\s(?:--(?:message|title|body)(?:\s+|=)|-[mtb](?:\s+|=)?)$/
const SINGLE_QUOTED = /'[^']*'/y
const DOUBLE_QUOTED = /"(?:[^"\\]|\\.)*"/y
// A double-quoted value that runs a command must stay visible to the write check.
const SUBSTITUTION = /\$\(|`/

// `2>&1`, `>&2` and `&>` are redirections, not command separators.
function isBoundary(command, i) {
  const c = command[i]
  if (c === '&')
    return !/[<>]/.test(command[i - 1] ?? '') && command[i + 1] !== '>'
  return c === ';' || c === '|' || c === '\n'
}

// A `#` at the start of a word, outside quotes, begins a comment.
const isComment = (command, i) =>
  command[i] === '#' && (i === 0 || /[\s;&|(]/.test(command[i - 1]))

// `<<` and `<<-` open a heredoc; `<<<` is a here-string.
const isHeredoc = (command, i) =>
  command[i] === '<' &&
  command[i + 1] === '<' &&
  command[i + 2] !== '<' &&
  command[i - 1] !== '<'

// The quoted value starting at `index` when it is a message of the command beginning at `start`.
function messageValue(command, start, index) {
  const head = command.slice(start, index)
  if (!MESSAGE_CMD.test(head) || !MESSAGE_OPTION.test(head)) return null
  const pattern = command[index] === "'" ? SINGLE_QUOTED : DOUBLE_QUOTED
  pattern.lastIndex = index
  const value = pattern.exec(command)?.[0]
  if (!value || (command[index] === '"' && SUBSTITUTION.test(value)))
    return null
  return value
}

/**
 * Blanks message text in git commit and gh pr arguments, so prose is not read as a write target.
 * One quote-aware scan treats `;`, `&&`, `|`, newlines and parentheses as command boundaries at any
 * depth (including `$(...)` and backticks), and blanks only values that belong to the arguments of
 * the command that starts the current segment.
 * @param {string} command Raw command text, before any path normalisation.
 * @returns {string}
 */
function stripMessages(command) {
  let result = ''
  let copied = 0
  // Each frame is a command context (root, `(`, backtick) or a quote; `start` is where its current command began.
  const stack = [{ type: 'root', start: 0 }]
  for (let i = 0; i < command.length; i++) {
    const c = command[i]
    const top = stack.at(-1)
    const quoted = top.type === "'" || top.type === '"'
    if (top.type === "'") {
      if (c === "'") stack.pop()
    } else if (c === '\\') {
      // Bash escapes a quote with a backslash; PowerShell does not. Fail closed: stop blanking here.
      if (command[i + 1] === '"' || (!quoted && command[i + 1] === "'")) break
      i++
    } else if (!quoted && isComment(command, i)) {
      // A comment runs to the end of the line; a trailing backslash does not join the next line.
      const end = command.indexOf('\n', i)
      i = end === -1 ? command.length : end - 1
    } else if (!quoted && isHeredoc(command, i)) {
      // A heredoc body is data or commands, depending on its delimiter; never blank it.
      break
    } else if (top.type === '"' && c === '"') {
      stack.pop()
    } else if (top.type === '`' && c === '`') {
      stack.pop()
    } else if (quoted && c !== '$' && c !== '`') {
      continue
    } else if (c === "'" || c === '"') {
      const value = quoted ? null : messageValue(command, top.start, i)
      if (value?.includes('\\"')) break
      if (value) {
        result += `${command.slice(copied, i)}${c}${c}`
        i += value.length - 1
        copied = i + 1
      } else {
        stack.push({ type: c })
      }
    } else if (c === '`') {
      stack.push({ type: c, start: i + 1 })
    } else if (c === '$' && command[i + 1] === '(') {
      i++
      stack.push({ type: '(', start: i + 1 })
    } else if (c === '(') {
      stack.push({ type: '(', start: i + 1 })
    } else if (c === ')' && top.type === '(') {
      stack.pop()
    } else if (!quoted && isBoundary(command, i)) {
      top.start = i + 1
    }
  }
  return result + command.slice(copied)
}

function checkWrites(command, role, cwd, tool) {
  const text = stripMessages(command).replace(/\\/g, '/')
  for (const raw of writeTargets(text, /^powershell$/i.test(tool))) {
    const path = normalisePath(raw, cwd)
    if (SAFE_WRITE_TARGET.test(path)) continue
    const result = checkPath(raw, 'edit', role, cwd)
    if (result) return result
  }
  return null
}

function checkCommand(command, role, cwd, tool, lookupPrAuthor) {
  const text = command.replace(/\\/g, '/')
  for (const [pattern, reason] of DENY_COMMANDS) {
    if (!pattern.test(text)) continue
    if (pattern === MERGE_CLI && isDependabotMerge(text, cwd, lookupPrAuthor))
      continue
    return { decision: 'deny', reason }
  }
  if (STATE_PATH.test(text.toLowerCase()) && STATE_WRITE.test(text))
    return { decision: 'deny', reason: STATE_REASON }
  if (mentionsSecretEnv(text)) return { decision: 'deny', reason: ENV_REASON }
  return checkWrites(command, role, cwd, tool)
}

function checkPath(raw, kind, role, cwd) {
  const path = normalisePath(raw, cwd)
  if (isSecretEnvFile(path)) return { decision: 'deny', reason: ENV_REASON }
  if (kind !== 'edit') return null
  if (STATE_PATH.test(path)) return { decision: 'deny', reason: STATE_REASON }
  if (!roleMayEdit(role, path)) {
    return {
      decision: 'deny',
      reason: `The ${role} agent may not edit ${raw}; hand the change to the right agent.`
    }
  }
  if (GUARD_PATH.test(path))
    return {
      decision: 'ask',
      reason:
        'Editing agent, hook or workspace settings: confirm with the user.'
    }
  return null
}

/**
 * Decides whether a tool call may run.
 * @param {object} event Parsed hook payload.
 * @param {string} [role] AIP agent role, used to restrict which paths it may edit.
 * @param {typeof ghPrAuthor} [lookupPrAuthor] Finds a pull request's author; replaced in tests.
 * @returns {{ decision: 'deny' | 'ask' | null, reason?: string }}
 */
export function decide(event, role, lookupPrAuthor = ghPrAuthor) {
  const { tool, input } = readEvent(event)
  for (const [pattern, reason] of DENY_TOOLS) {
    if (pattern.test(tool)) return { decision: 'deny', reason }
  }
  const kind = classify(tool)
  const cwd = typeof event?.cwd === 'string' ? event.cwd : undefined
  const { commands, paths } = collectStrings(input)
  const found = [
    ...commands.map((command) =>
      checkCommand(command, role, cwd, tool, lookupPrAuthor)
    ),
    ...paths.map((path) => checkPath(path, kind, role, cwd))
  ].filter(Boolean)
  const denied = found.find((result) => result.decision === 'deny')
  if (denied) return denied
  for (const [pattern, reason] of ASK_TOOLS) {
    if (pattern.test(tool)) return { decision: 'ask', reason }
  }
  for (const command of commands) {
    for (const [pattern, reason] of ASK_COMMANDS) {
      if (pattern.test(command)) return { decision: 'ask', reason }
    }
  }
  return found[0] ?? { decision: null }
}

/**
 * Builds hook output that both the Local and Copilot harnesses read.
 * @param {{ decision: string | null, reason?: string }} result Decision from `decide`.
 * @returns {object}
 */
export function toOutput(result) {
  if (!result.decision) return {}
  return {
    permissionDecision: result.decision,
    permissionDecisionReason: result.reason,
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: result.decision,
      permissionDecisionReason: result.reason
    }
  }
}

// Hooks start in different folders by harness (workspace root, repository root, agent folder), so the
// launcher walks up from its working directory to find this script. It runs in bash, sh, cmd and
// PowerShell and sits in YAML, so the code has no quotes, $, backticks, %, ! or \: `/text/.source` is
// the string 'text'. Not found is a deny, never a pass. A non-zero or missing guard status (crash,
// kill, signal) also maps to 2, because only exit 2 blocks in the Local harness.
const str = (text) => `/${text}/.source`
const LAUNCHER = [
  `const p=require(${str('path')}),f=require(${str('fs')});let d=process.cwd(),s;`,
  `for(;;){const c=p.join(d,${str('ai-platform-agents')},${str('scripts')},${str('aip-guard.mjs')});`,
  'if(f.existsSync(c)){s=c;break}if(p.dirname(d)===d)break;d=p.dirname(d)}',
  `if(s===undefined){const m=${str('AIP guard: aip-guard.mjs not found above ')}+process.cwd();`,
  `process.stdout.write(JSON.stringify({permissionDecision:${str('deny')},permissionDecisionReason:m}));`,
  'console.error(m);process.exit(2)}',
  `const r=require(${str('child_process')}).spawnSync(process.execPath,[s].concat(process.argv.slice(1)),{stdio:${str('inherit')}});`,
  'process.exit(r.status===0?0:2)'
].join('')

/**
 * The hook command every agent and hook file uses to run this guard, from any working directory.
 * @param {string} [role] AIP agent role; omit for the role-less repository-wide guard.
 * @returns {string}
 */
export function guardHookCommand(role) {
  return `node -e "${LAUNCHER}" --${role ? ` --role ${role}` : ''}`
}

function main() {
  const roleIndex = process.argv.indexOf('--role')
  const role = roleIndex > -1 ? process.argv[roleIndex + 1] : undefined
  let event
  try {
    event = JSON.parse(readFileSync(0, 'utf8') || '{}')
  } catch {
    process.stdout.write('{}')
    return
  }
  const result = decide(event, role)
  process.stdout.write(JSON.stringify(toOutput(result)))
  if (result.decision === 'deny') {
    process.stderr.write(`AIP guard: ${result.reason}\n`)
    process.exitCode = 2
  }
}

const invoked = process.argv[1] ? resolve(process.argv[1]).toLowerCase() : ''
if (invoked === fileURLToPath(import.meta.url).toLowerCase()) main()
