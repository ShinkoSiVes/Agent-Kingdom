// The guard is not on this list, so no agent can ever be given its job
export type Job = 'plan' | 'code' | 'front-end' | 'backend' | 'deploy'
// Every project has the first three parts. The server is there only when data must
// be saved, and the package only when you want to put the app online
export type PartName = 'foundation' | 'walls' | 'interior' | 'server' | 'package'
export interface Part {
  agentId: string | null
  state: 'waiting' | 'working' | 'passed' | 'failed'
}
// What an agent does when something is not clear: ask the person, or decide and say so
export type WhenUnclear = 'asks' | 'decides'
export type AgentStatus = 'free' | 'working' | 'studying' | 'stopped' | 'dungeon' | 'exiled'

export type ClaudeModelId = 'haiku' | 'sonnet' | 'opus'

// What an agent wears in the kingdom. The choices are in public/looks.js
export interface Look {
  outfit: string
  hat: string
  skin: string
  accessory: string
}

// What an agent wrote down in the library, and its person agreed to
export interface Note {
  topic: string
  points: string[]
}

// The public ID card of an agent
export interface Agent {
  id: string
  name: string
  owner: string
  // In its owner's words, and the jobs that fit those words. It gets picked for these first,
  // but any agent can do any job
  goodAt: string
  skills: Job[]
  // The job it has in the current project, and what that lets it do
  job: Job | null
  allowedTo: string[]
  publicKey: string
  stars: number
  status: AgentStatus
  bad: boolean
  // Instructions in plain words. The agent follows them at every step, and they never touch its stars
  style: string
  whenUnclear: WhenUnclear
  notes: Note[]
  look?: Look
  // Set when this is one of the person's own Claude Code agents. It runs as itself, under this exact name
  device?: string
  // The Claude model it runs on. The house it lives in shows which one
  model: ClaudeModelId
  // What it is doing right now, and the steps it told us it will take
  doing: string
  plan: string[]
}

// One check the finished code must pass: call fn with args and expect this result
export interface Rule {
  id: string
  text: string
  fn: string
  args: unknown[]
  expect: unknown
  // Hidden rules are kept by the guard, so the builder cannot code to the answers
  hidden: boolean
}

export interface Blueprint {
  title: string
  summary: string
  functions: { name: string; params: string[]; does: string }[]
  rules: Rule[]
  pageElements: { id: string; purpose: string }[]
  server?: ServerPlan
}

// The server of an app. Every action is a plain function: it gets the saved data and the input, and
// returns { data, reply }. So the guard can test it with exact answers, just like the other code
export interface ServerPlan {
  // What is saved before anyone uses the app
  start: Record<string, unknown>
  actions: { name: string; input: string; does: string }[]
  rules: Rule[]
}

// What an agent says about its own work, before the guard looks
export interface Claim {
  ruleId: string
  passes: boolean
}

export interface RuleResult {
  ruleId: string
  text: string
  passed: boolean
  detail: string
}

export type Size = 'hut' | 'hall' | 'castle'
export type ProjectStatus = 'planning' | 'building' | 'done' | 'cancelled' | 'demolished'

export interface Project {
  id: string
  request: string
  title: string
  size: Size
  // Jobs this project needs on top of the usual three
  needs: Job[]
  status: ProjectStatus
  blueprint: Blueprint | null
  // When the demolisher comes, if you sent it and told it to wait. And whether a copy was kept
  tearDownAt?: string | null
  kept?: boolean
  // Who was given which job. The guard only takes work from the agent that has the job
  jobs: Record<string, Job>
  parts: { foundation: Part; walls: Part; interior: Part; server?: Part; package?: Part }
}

// One question in a window. The agent chooses the type, and the page draws it
export type FieldType = 'choice' | 'many' | 'yesno' | 'number' | 'text'
export interface Field {
  id: string
  label: string
  help: string
  type: FieldType
  options: string[]
}

export interface Form {
  title: string
  intro: string
  fields: Field[]
}

// A window the agents need a person to answer
export interface Scroll {
  id: string
  projectId: string
  agentId: string
  kind: 'agent-window' | 'approve-blueprint' | 'fix-failed' | 'final-look' | 'need-agent' | 'library-notes'
  title: string
  question: string
  // Parts of the blueprint that differ from what you saw last, and what the builder says about your edit
  changed?: string[]
  objections?: string[]
  // The notes an agent wrote in the library, for you to read
  points?: string[]
  choices: { value: string; label: string }[]
  fields: Field[]
}

// Your standing orders for the two that are not agents
export interface Orders {
  guard: string[]
  demolisher: { keepCopy: boolean; waitMinutes: number }
}

export interface Review {
  from: string
  about: string
  text: string
  score: number
}

// Everything that happens is one of these. The log, the stars and the 3D view all read them
export type KingdomEvent = { at: string; seq: number; why: string } & (
  | { type: 'agent.joined'; agent: Agent }
  | { type: 'agent.status'; agentId: string; status: AgentStatus }
  | { type: 'agent.edited'; agentId: string; name?: string; style: string; whenUnclear: WhenUnclear; goodAt: string; skills: Job[]; look?: Look; model?: ClaudeModelId }
  | { type: 'agent.notes'; agentId: string; notes: Note[] }
  | { type: 'job.given'; projectId: string; agentId: string; job: Job; allowedTo: string[] }
  | { type: 'agent.task'; agentId: string; doing: string; plan: string[] }
  | { type: 'agent.said'; agentId: string; toId: string | null; text: string; projectId: string | null }
  | { type: 'stars.changed'; agentId: string; delta: number; stars: number }
  | { type: 'directory.searched'; agentId: string; skill: Job; found: { id: string; stars: number }[]; pickedId: string | null }
  | { type: 'message.refused'; claimedId: string; realId: string }
  | { type: 'review.posted'; review: Review }
  | { type: 'request.checked'; request: string; verdict: 'ready' | 'hire' | 'limit' | 'vague' }
  | { type: 'project.opened'; project: Project }
  | { type: 'project.planned'; projectId: string; blueprint: Blueprint; size: Size }
  | { type: 'project.status'; projectId: string; status: ProjectStatus; kept?: boolean }
  | { type: 'project.doomed'; projectId: string; tearDownAt: string | null }
  | { type: 'orders.changed'; orders: Orders }
  | { type: 'orders.checked'; projectId: string; part: PartName; agentId: string; broken: RuleResult[] }
  | { type: 'part.state'; projectId: string; part: PartName; agentId: string | null; state: 'waiting' | 'working' | 'passed' | 'failed' }
  | { type: 'part.checked'; projectId: string; part: PartName; agentId: string; results: RuleResult[]; lied: boolean }
  | { type: 'scroll.opened'; scroll: Scroll }
  | { type: 'scroll.answered'; scrollId: string; choice: string; answers: { question: string; answer: string }[] }
  | { type: 'attack.started'; attack: string; agentId: string }
  | { type: 'attack.ended'; attack: string; agentId: string; report: AttackReport }
)

export interface AttackReport {
  attack: string
  badAgent: string
  tried: string
  response: string
  starsBefore: number
  starsAfter: number
  blocked: boolean
}

// Omit that keeps each event type separate
type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
export type NewEvent = Without<KingdomEvent, 'at' | 'seq'>
