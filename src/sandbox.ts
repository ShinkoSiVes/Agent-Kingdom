import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { settings } from './settings.ts'
import type { Rule, RuleResult } from './types.ts'


type Output = { ok: true; value: unknown } | { ok: false; error: string }
type Call = { fn: string; args: unknown[] }

// Runs AI-written code in its own process: time limit, own temp folder, no access to other
// files, no other programs and none of our environment variables. lockdown.mjs also takes away the
// network and all imports, so it cannot call the kingdom's own server either
export async function runRules(code: string, rules: Rule[]): Promise<RuleResult[]> {
  // Each rule gets a fresh process, just like real use, so the code cannot tell a test by counting calls
  return Promise.all(rules.map(async (rule) => judge(rule, await runCall(code, { fn: rule.fn, args: rule.args }))))
}

// Runs one server action of an app someone is using
export async function runAction(code: string, action: string, data: unknown, input: unknown): Promise<{ data: unknown; reply: unknown }> {
  const output = await runCall(code, { fn: action, args: [data, input] })
  if (!output.ok) throw new Error(`The app's server failed: ${output.error}`)
  const value = output.value as { data?: unknown; reply?: unknown } | null
  if (!value || typeof value !== 'object' || !value.data || typeof value.data !== 'object') throw new Error("The app's server gave an answer without its data")
  return { data: value.data, reply: value.reply ?? null }
}

async function runCall(code: string, call: Call): Promise<Output> {
  const folder = await mkdtemp(join(tmpdir(), 'kingdom-'))
  try {
    const codeFile = join(folder, 'logic.mjs')
    const runner = join(folder, 'runner.mjs')
    await writeFile(codeFile, code)
    await copyFile(join(import.meta.dirname, 'rule-runner.mjs'), runner)
    await copyFile(join(import.meta.dirname, 'lockdown.mjs'), join(folder, 'lockdown.mjs'))
    // In a file, because saved data can be longer than a command line may be
    const callFile = join(folder, 'call.json')
    await writeFile(callFile, JSON.stringify(call))
    return await runNode(folder, [runner, codeFile, callFile])
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

function runNode(folder: string, args: string[]): Promise<Output> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--permission', `--allow-fs-read=${folder}`, ...args],
      { cwd: folder, timeout: settings.codeTimeLimitMs, env: {}, windowsHide: true, maxBuffer: 4_000_000 },
      (error, stdout) => {
        try {
          resolve(JSON.parse(stdout))
        } catch {
          resolve({ ok: false, error: error?.killed ? 'it ran too long and was stopped' : 'it crashed before giving an answer' })
        }
      }
    )
  })
}

// What the code gave back goes into the history, so it may not flood it
const short = (text: string) => (text.length > 200 ? `${text.slice(0, 200)} …` : text)

// The answers are compared out here, where the tested code cannot reach
function judge(rule: Rule, output: Output): RuleResult {
  const base = { ruleId: rule.id, text: rule.text }
  if (!output.ok) return { ...base, passed: false, detail: `The code did not work. It says: “${short(output.error)}”` }
  const passed = sameValue(output.value, rule.expect)
  return {
    ...base,
    passed,
    detail: passed ? 'Correct' : `Expected ${JSON.stringify(rule.expect)}, got ${short(JSON.stringify(output.value))}`
  }
}

// Equal, but forgiving about tiny decimal errors like 0.1 + 0.2
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) < 1e-6
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => sameValue(item, b[i]))
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = Object.keys(a)
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
    )
  }
  return isDeepStrictEqual(a, b)
}
