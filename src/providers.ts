import { execFile } from 'node:child_process'
import Anthropic from '@anthropic-ai/sdk'
import { ClaudeModel, effortFor, type Ask, type Model, type OnUsed } from './model.ts'
import { settings } from './settings.ts'

// Lets each person run the agents on their own AI account.
// A key lives only in this program's memory: it is never saved, logged, or sent back to the page

interface ChatService {
  name: string
  url: string
  // Asking this address costs nothing and fails when the key is wrong
  checkAt: string
  usable: RegExp
  unusable: RegExp
  takesEffort: boolean
  extra: Record<string, unknown>
}

const otherKinds = /audio|realtime|image|transcribe|tts|search|instruct|embedding|live|moderation|codex/
const chatServices: Record<string, ChatService> = {
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1', checkAt: '/models', usable: /^(gpt-|o\d)/, unusable: otherKinds, takesEffort: true, extra: {} },
  gemini: { name: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai', checkAt: '/models', usable: /^gemini-/, unusable: otherKinds, takesEffort: true, extra: {} },
  openrouter: { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', checkAt: '/key', usable: /./, unusable: otherKinds, takesEffort: false, extra: { max_tokens: 16000 } }
}
const names: Record<string, string> = {
  'claude-plan': 'Claude plan',
  claude: 'Claude',
  ...Object.fromEntries(Object.entries(chatServices).map(([id, service]) => [id, service.name]))
}

// What the page may know. The key is not in here
export interface ConnectionView {
  provider: string
  name: string
  model: string
  models: string[]
  used: { input: number; output: number; calls: number }
}

export class Connection {
  private provider = ''
  private key = ''
  private models: string[] = []
  private model = ''
  private used = { input: 0, output: 0, calls: 0 }
  private readonly onChange: () => void

  constructor(onChange: () => void = () => {}) {
    this.onChange = onChange
  }

  view(): ConnectionView {
    return { provider: this.provider, name: names[this.provider] ?? '', model: this.model, models: this.models, used: { ...this.used } }
  }

  // Checks the account before anything is kept, so a typing mistake shows up here and not mid-project
  async connect(provider: string, key: string): Promise<void> {
    if (!Object.hasOwn(names, provider)) throw new Error('Pick which AI to use')
    if (provider !== 'claude-plan' && !/^[\x21-\x7e]{8,300}$/.test(key)) throw new Error('That does not look like an API key')
    const models = provider === 'claude-plan' ? await planModels() : provider === 'claude' ? await claudeModels(key) : await chatModels(chatServices[provider]!, key)
    if (!models.length) throw new Error(`This ${names[provider]} account has no model the agents can use`)
    this.provider = provider
    this.key = provider === 'claude-plan' ? '' : key
    this.models = models
    this.model = models.find((id) => id.includes('sonnet') && provider !== 'openrouter') ?? ''
    this.used = { input: 0, output: 0, calls: 0 }
    this.onChange()
  }

  choose(model: string): void {
    if (!this.models.includes(model)) throw new Error('Pick a model from the list')
    this.model = model
    this.onChange()
  }

  forget(): void {
    this.provider = this.key = this.model = ''
    this.models = []
    this.onChange()
  }

  // The model the agents talk to for one project
  open(): Model {
    if (!this.provider) throw new Error('Connect an AI first')
    if (!this.model) throw new Error('Pick a model first')
    const onUsed: OnUsed = ({ input, output }) => {
      this.used = { input: this.used.input + input, output: this.used.output + output, calls: this.used.calls + 1 }
      this.onChange()
    }
    if (this.provider === 'claude-plan') return new ClaudeModel(this.model, onUsed)
    if (this.provider === 'claude') return new ClaudeKeyModel(this.key, this.model, onUsed)
    return new ChatModel(chatServices[this.provider]!, this.key, this.model, onUsed)
  }
}

// The base address is set here so nothing on the computer can point the key somewhere else
const claudeClient = (key: string) => new Anthropic({ apiKey: key, authToken: null, baseURL: 'https://api.anthropic.com', logLevel: 'off' })

class ClaudeKeyModel implements Model {
  readonly label: string
  private readonly client: Anthropic
  private readonly model: string
  private readonly onUsed: OnUsed
  private effortWorks = true

  constructor(key: string, model: string, onUsed: OnUsed) {
    this.client = claudeClient(key)
    this.model = model
    this.onUsed = onUsed
    this.label = `live (${model})`
  }

  async ask(question: Ask): Promise<string> {
    const { step, system, prompt, signal } = question
    const limit = AbortSignal.any([signal, AbortSignal.timeout(settings.modelTimeLimitMs)])
    try {
      const effort = this.effortWorks ? { output_config: { effort: effortFor(step) } } : {}
      const stream = this.client.messages.stream(
        { model: this.model, max_tokens: 32000, system, messages: [{ role: 'user', content: prompt }], ...effort },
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
      // Some older models have no effort setting
      if (error instanceof Anthropic.BadRequestError && this.effortWorks && /effort/.test(error.message)) {
        this.effortWorks = false
        return this.ask(question)
      }
      throw error instanceof Anthropic.APIError ? new Error(explain('Claude', error.status)) : error
    }
  }
}

// OpenAI, Gemini and OpenRouter all understand the same kind of request
export class ChatModel implements Model {
  readonly label: string
  private readonly service: ChatService
  private readonly key: string
  private readonly model: string
  private readonly onUsed: OnUsed
  private effortWorks: boolean

  constructor(service: ChatService, key: string, model: string, onUsed: OnUsed) {
    this.service = service
    this.key = key
    this.model = model
    this.onUsed = onUsed
    this.effortWorks = service.takesEffort
    this.label = `live (${model})`
  }

  async ask(question: Ask): Promise<string> {
    const { step, system, prompt, signal } = question
    const { name, extra } = this.service
    const messages = [{ role: 'system', content: system }, { role: 'user', content: prompt }]
    const effort = this.effortWorks ? { reasoning_effort: effortFor(step) } : {}
    const limit = AbortSignal.any([signal, AbortSignal.timeout(settings.modelTimeLimitMs)])
    const { status, body } = await call(this.service, this.key, '/chat/completions', limit, { model: this.model, messages, ...effort, ...extra })
    if (status === 400 && this.effortWorks && /reasoning/i.test(JSON.stringify(body))) {
      this.effortWorks = false
      return this.ask(question)
    }
    if (status !== 200) throw new Error(explain(name, status))
    this.onUsed({ input: body.usage?.prompt_tokens ?? 0, output: body.usage?.completion_tokens ?? 0 })
    const { finish_reason, message } = body.choices?.[0] ?? {}
    if (finish_reason === 'length') throw new Error('The answer was too long and got cut off')
    if (finish_reason === 'content_filter' || !message?.content) throw new Error(`${name} gave no answer to this request`)
    return message.content
  }
}

async function claudeModels(key: string): Promise<string[]> {
  try {
    const ids: string[] = []
    for await (const model of claudeClient(key).models.list({}, { timeout: 15000, maxRetries: 1 })) ids.push(model.id)
    return ids
  } catch (error) {
    throw new Error(explain('Claude', error instanceof Anthropic.APIError ? error.status : undefined))
  }
}

async function chatModels(service: ChatService, key: string): Promise<string[]> {
  const get = async (path: string) => {
    const { status, body } = await call(service, key, path, AbortSignal.timeout(15000))
    // Gemini answers 400 to a wrong key, the others 401
    if (status !== 200) throw new Error(explain(service.name, status === 400 ? 401 : status))
    return body
  }
  const checked = await get(service.checkAt)
  const { data = [] } = service.checkAt === '/models' ? checked : await get('/models')
  const ids: string[] = data.map((model: { id: string }) => String(model.id).replace(/^models\//, ''))
  return ids.filter((id) => service.usable.test(id) && !service.unusable.test(id)).sort()
}

// The Claude plan needs no key: it uses the Claude Code sign-in already on this computer
function planModels(): Promise<string[]> {
  return new Promise((resolve, reject) => {
    execFile('claude', ['auth', 'status'], { windowsHide: true, timeout: 15000 }, (_error, out) => {
      try {
        if (JSON.parse(out).loggedIn) return resolve(['sonnet', 'opus', 'haiku'])
      } catch {}
      reject(new Error('Claude Code is not installed or not signed in on this computer. Install it and sign in, or use an API key'))
    })
  })
}

async function call(service: ChatService, key: string, path: string, signal: AbortSignal, body?: unknown): Promise<{ status: number; body: any }> {
  const headers = { authorization: `Bearer ${key}`, 'content-type': 'application/json' }
  try {
    const res = await fetch(service.url + path, { method: body ? 'POST' : 'GET', headers, signal, redirect: 'error', ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: res.status, body: await res.json().catch(() => ({})) }
  } catch {
    signal.throwIfAborted()
    throw new Error(explain(service.name))
  }
}

// Our own words only: a provider's error text can repeat the key
function explain(name: string, status?: number): string {
  if (!status) return `Could not reach ${name}. Check the internet connection`
  if (status === 401 || status === 403) return `${name} did not accept this key`
  if (status === 402) return `This ${name} account is out of credit`
  if (status === 429) return `This ${name} account hit its limit or is out of credit`
  if (status === 404) return `${name} does not offer this model to this key`
  return `${name} could not answer (error ${status})`
}
