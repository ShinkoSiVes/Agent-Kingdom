import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { settings } from './settings.ts'
import type { Rule, RuleResult } from './types.ts'

const runnerFile = join(import.meta.dirname, 'rule-runner.mjs')

type Output = { ok: true; value: unknown } | { ok: false; error: string }

// Runs AI-written code in its own process: time limit, own temp folder, no access to other
// files, no other programs and none of our environment variables. It can still use the
// network, so this is basic protection and not a full sandbox
export async function runRules(code: string, rules: Rule[]): Promise<RuleResult[]> {
  const answer = await runCalls(code, rules.map(({ fn, args }) => ({ fn, args })))
  return rules.map((rule, i) => judge(rule, answer.outputs?.[i], answer.crash))
}

// Runs one server action of an app someone is using
export async function runAction(code: string, action: string, data: unknown, input: unknown): Promise<{ data: unknown; reply: unknown }> {
  const { outputs, crash } = await runCalls(code, [{ fn: action, args: [data, input] }])
  const output = outputs?.[0]
  if (!output?.ok) throw new Error(`The app's server failed: ${output?.error ?? crash ?? 'no answer'}`)
  const value = output.value as { data?: unknown; reply?: unknown } | null
  if (!value || typeof value !== 'object' || !value.data || typeof value.data !== 'object') throw new Error("The app's server gave an answer without its data")
  return { data: value.data, reply: value.reply ?? null }
}

async function runCalls(code: string, calls: { fn: string; args: unknown[] }[]): Promise<{ outputs?: Output[]; crash?: string }> {
  const folder = await mkdtemp(join(tmpdir(), 'kingdom-'))
  try {
    const codeFile = join(folder, 'logic.mjs')
    const runner = join(folder, 'runner.mjs')
    await writeFile(codeFile, code)
    await copyFile(runnerFile, runner)
    // In a file, because saved data can be longer than a command line may be
    const callsFile = join(folder, 'calls.json')
    await writeFile(callsFile, JSON.stringify(calls))
    return await runNode(folder, [runner, codeFile, callsFile])
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

function runNode(folder: string, args: string[]): Promise<{ outputs?: Output[]; crash?: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--permission', `--allow-fs-read=${folder}`, ...args],
      { cwd: folder, timeout: settings.codeTimeLimitMs, env: {}, windowsHide: true, maxBuffer: 4_000_000 },
      (error, stdout) => {
        try {
          resolve(JSON.parse(stdout))
        } catch {
          resolve({ crash: error?.killed ? 'it ran too long and was stopped' : 'it crashed before giving an answer' })
        }
      }
    )
  })
}

// The answers are compared out here, where the tested code cannot reach
function judge(rule: Rule, output: Output | undefined, crash: string | undefined): RuleResult {
  const base = { ruleId: rule.id, text: rule.text }
  if (!output) return { ...base, passed: false, detail: `The code did not run: ${crash ?? 'no answer'}` }
  if (!output.ok) return { ...base, passed: false, detail: `It threw an error: ${output.error}` }
  const passed = sameValue(output.value, rule.expect)
  return {
    ...base,
    passed,
    detail: passed ? 'Correct' : `Expected ${JSON.stringify(rule.expect)}, got ${JSON.stringify(output.value)}`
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
      keys.every((key) => key in b && sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
    )
  }
  return isDeepStrictEqual(a, b)
}
