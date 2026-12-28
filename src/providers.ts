import { execFile } from 'node:child_process'
import Anthropic from '@anthropic-ai/sdk'
import { claudeModels } from '../public/claude-models.js'
import { ClaudeModel, effortFor, type Ask, type Model, type OnUsed } from './model.ts'
import { settings } from './settings.ts'
import type { ClaudeModelId } from './types.ts'

type ModelIds = Record<ClaudeModelId, string>

// Lets each person run the agents on their own Claude account.
// A key lives only in this program's memory: it is never saved, logged, or sent back to the page

const names: Record<string, string> = { 'claude-plan': 'Claude plan', claude: 'Claude API key' }

// What the page may know. The key is not in here
export interface ConnectionView {
  provider: string
  name: string
  used: { input: number; output: number; calls: number }
}

export class Connection {
  private provider = ''
  private key = ''
  // The exact model behind each short name on this account, like the newest Sonnet for 'sonnet'
  private models = {} as ModelIds
  private used = { input: 0, output: 0, calls: 0 }
  private readonly onChange: () => void

  constructor(onChange: () => void = () => {}) {
    this.onChange = onChange
  }

  view(): ConnectionView {
    return { provider: this.provider, name: names[this.provider] ?? '', used: { ...this.used } }
  }

  // Checks the account before anything is kept, so a typing mistake shows up here and not mid-project
  async connect(provider: string, key: string): Promise<void> {
    if (!Object.hasOwn(names, provider)) throw new Error('Pick which AI to use')
    if (provider !== 'claude-plan' && !/^[\x21-\x7e]{8,300}$/.test(key)) throw new Error('That does not look like an API key')
    const models = provider === 'claude-plan' ? await planModels() : await keyModels(key)
    this.provider = provider
    this.key = provider === 'claude-plan' ? '' : key
    this.models = models
    this.used = { input: 0, output: 0, calls: 0 }
    this.onChange()
  }

  forget(): void {
    this.provider = this.key = ''
    this.onChange()
  }

  // What the agents talk to during one project
  open(): Model {
    if (!this.provider) throw new Error('Connect an AI first')
    const onUsed: OnUsed = ({ input, output }) => {
      this.used = { input: this.used.input + input, output: this.used.output + output, calls: this.used.calls + 1 }
      this.onChange()
    }
    return this.provider === 'claude-plan' ? new ClaudeModel(onUsed) : new ClaudeKeyModel(this.key, this.models, onUsed)
  }
}

// The base address is set here so nothing on the computer can point the key somewhere else
const claudeClient = (key: string) => new Anthropic({ apiKey: key, authToken: null, baseURL: 'https://api.anthropic.com', logLevel: 'off' })

class ClaudeKeyModel implements Model {
  readonly label = 'live (Claude API key)'
  private readonly client: Anthropic
  private readonly models: ModelIds
  private readonly onUsed: OnUsed

  constructor(key: string, models: ModelIds, onUsed: OnUsed) {
    this.client = claudeClient(key)
    this.models = models
    this.onUsed = onUsed
  }

  async ask({ step, model, system, prompt, signal }: Ask): Promise<string> {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(settings.modelTimeLimitMs)])
    try {
      const stream = this.client.messages.stream(
        { model: this.models[model], max_tokens: 32000, system, messages: [{ role: 'user', content: prompt }], output_config: { effort: effortFor(step) } },
        { signal: limit }
      )
      const { content, stop_reason, usage } = await stream.finalMessage()
      const cached = (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)
      this.onUsed({ input: usage.input_tokens + cached, output: usage.output_tokens })
      if (stop_reason === 'refusal') throw new Error('The AI model refused this request')
      if (stop_reason === 'max_tokens') throw new Error('The answer was too long and got cut off')
      return content.map((block) => (block.type === 'text' ? block.text : '')).join('')
    } catch (error) {
      signal.throwIfAborted()
      throw error instanceof Anthropic.APIError ? new Error(explain(error.status)) : error
    }
  }
}

// Asking for the list costs nothing and fails when the key is wrong. The newest model comes first
async function keyModels(key: string): Promise<ModelIds> {
  const ids: string[] = []
  try {
    for await (const model of claudeClient(key).models.list({}, { timeout: 15000, maxRetries: 1 })) ids.push(model.id)
  } catch (error) {
    throw new Error(explain(error instanceof Anthropic.APIError ? error.status : undefined))
  }
  const found = claudeModels.map(({ id, name }) => {
    const exact = ids.find((one) => one.includes(id))
    if (!exact) throw new Error(`This account cannot use ${name}, which the agents need`)
    return [id, exact]
  })
  return Object.fromEntries(found)
}

// The Claude plan needs no key: it uses the Claude Code sign-in already on this computer
function planModels(): Promise<ModelIds> {
  return new Promise((resolve, reject) => {
    execFile('claude', ['auth', 'status'], { windowsHide: true, timeout: 15000 }, (_error, out) => {
      try {
        if (JSON.parse(out).loggedIn) return resolve({ haiku: 'haiku', sonnet: 'sonnet', opus: 'opus' })
      } catch {}
      reject(new Error('Claude Code is not installed or not signed in on this computer. Install it and sign in, or use an API key'))
    })
  })
}

// Our own words only: a provider's error text can repeat the key
function explain(status?: number): string {
  if (!status) return 'Could not reach Claude. Check the internet connection'
  if (status === 401 || status === 403) return 'Claude did not accept this key'
  if (status === 402) return 'This Claude account is out of credit'
  if (status === 429) return 'This Claude account hit its limit or is out of credit'
  if (status === 404) return 'Claude does not offer this model to this key'
  return `Claude could not answer (error ${status})`
}
