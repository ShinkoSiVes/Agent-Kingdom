import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { settings } from './settings.ts'
import type { NewAgent } from './registry.ts'
import type { ClaudeModelId, Job } from './types.ts'

// One question to an AI model. `step` names the question, so a recorded run can be replayed
export interface Ask {
  step: string
  model: ClaudeModelId
  // The person's own Claude Code agent that should answer, if it is one
  device?: string
  system: string
  prompt: string
  signal: AbortSignal
}

export interface Model {
  readonly label: string
  ask(question: Ask): Promise<string>
}

// Tokens one answer used. Whoever pays gets to see them
export interface Used {
  input: number
  output: number
}
export type OnUsed = (used: Used) => void

// Thinking costs tokens. Only the plan needs careful work, because the guard's rules come from it
export const effortFor = (step: string): 'low' | 'medium' => (/blueprint$|^answer-objections$/.test(step) && step !== 'review-blueprint' ? 'medium' : 'low')

// Agents made in the kingdom have every tool switched off and can only answer with text.
// An agent from the person's computer runs as itself. It may read its own skills, and nothing else:
// no commands, files, internet or hooks
export function claudeArgs({ step, model, system, device }: Omit<Ask, 'signal' | 'prompt'>): string[] {
  const args = ['-p', '--model', model, '--effort', effortFor(step), '--strict-mcp-config', '--no-session-persistence', '--output-format', 'json']
  if (!device) return [...args, '--safe-mode', '--tools', '', '--system-prompt', system]
  const locks = JSON.stringify({ disableAllHooks: true, disableSkillShellExecution: true })
  return [...args, '--agent', device, '--tools', 'Skill', '--allowedTools', 'Skill', '--settings', locks, '--append-system-prompt', system]
}

// Runs the agents through the Claude command line
export class ClaudeModel implements Model {
  readonly label = 'live (Claude plan)'
  private readonly onUsed: OnUsed

  constructor(onUsed: OnUsed = () => {}) {
    this.onUsed = onUsed
  }

  ask({ prompt, signal, ...question }: Ask): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn('claude', claudeArgs(question), {
        cwd: tmpdir(),
        env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' },
        windowsHide: true,
        signal: AbortSignal.any([signal, AbortSignal.timeout(settings.modelTimeLimitMs)])
      })
      let out = ''
      let errors = ''
      child.stdout.setEncoding('utf8').on('data', (text) => (out += text))
      child.stderr.setEncoding('utf8').on('data', (text) => (errors += text))
      child.on('error', reject)
      child.on('close', (code) => {
        try {
          const answer = JSON.parse(out)
          const { input_tokens = 0, cache_creation_input_tokens = 0, cache_read_input_tokens = 0, output_tokens = 0 } = answer.usage ?? {}
          this.onUsed({ input: input_tokens + cache_creation_input_tokens + cache_read_input_tokens, output: output_tokens })
          if (answer.is_error) throw new Error(answer.result)
          resolve(answer.result)
        } catch (error) {
          reject(new Error(`The AI model did not answer (exit ${code}): ${errors || (error as Error).message}`))
        }
      })
      child.stdin.on('error', () => {})
      child.stdin.end(prompt)
    })
  }
}

// What was asked, which extra jobs it took and who was there, so the same run can be shown again
export interface Recorded {
  request: string
  needs: Job[]
  agents: NewAgent[]
}
type Recording = Recorded & { answers: { step: string; model: ClaudeModelId; text: string }[] }

// Passes questions to a real model and saves the answers, so the run can be shown again later
export class RecordingModel implements Model {
  readonly label: string
  private readonly answers: Recording['answers'] = []
  private readonly inner: Model
  private readonly file: string
  private readonly about: Recorded

  constructor(inner: Model, file: string, about: Recorded) {
    this.inner = inner
    this.file = file
    this.about = about
    this.label = inner.label
  }

  async ask(question: Ask): Promise<string> {
    const text = await this.inner.ask(question)
    // Orders for the guard are not part of a recording, because whoever plays it back has their own
    if (question.step !== 'check-orders') this.answers.push({ step: question.step, model: question.model, text })
    writeFileSync(this.file, JSON.stringify({ ...this.about, answers: this.answers }, null, 2))
    return text
  }
}

// Plays back the answers of an earlier real run. Everything else, guard included, still runs live
export class ReplayModel implements Model {
  readonly label = 'replay of a recorded run'
  readonly about: Recorded
  private readonly answers: Recording['answers']
  private next = 0

  constructor(file: string) {
    if (!existsSync(file)) throw new Error(`There is no recorded run at ${file}`)
    // Older recordings had no extra jobs and no list of agents
    const { request, needs = [], agents = [], answers } = JSON.parse(readFileSync(file, 'utf8')) as Recording
    this.about = { request, needs, agents }
    this.answers = answers
  }

  async ask({ step, signal }: Ask): Promise<string> {
    await new Promise((resolve) => setTimeout(resolve, 5000))
    signal.throwIfAborted()
    const answer = this.answers[this.next]
    if (answer?.step !== step) throw new Error(`The recording has no answer for "${step}" here`)
    this.next++
    return answer.text
  }
}
