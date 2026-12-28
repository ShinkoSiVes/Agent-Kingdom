import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { usualModel } from '../public/claude-models.js'
import { makeKeys, signMessage, type Envelope } from './identity.ts'
import { jobs, jobsThatFit } from './jobs.ts'
import type { EventLog } from './log.ts'
import { settings } from './settings.ts'
import type { Agent, ClaudeModelId, Job, Look, WhenUnclear } from './types.ts'

export interface NewAgent {
  name: string
  owner: string
  goodAt: string
  bad?: boolean
  style?: string
  whenUnclear?: WhenUnclear
  look?: Look
  model?: ClaudeModelId
  device?: string
}

// Names that look the same count as the same: Brick, BRICK, Br1ck and B rick
const lookOfName = (name: string) => name.toLowerCase().replace(/[ _-]/g, '').replace(/[1l]/g, 'i').replaceAll('0', 'o')
const reserved = new Set(['guard', 'theguard', 'demolisher', 'thedemolisher', 'you'].map(lookOfName))

// Keeps the ID cards and finds agents by what they can do
export class Registry {
  private readonly privateKeys = new Map<string, string>()
  private readonly counters = new Map<string, number>()
  private readonly log: EventLog
  private readonly keyFile: string | null

  constructor(log: EventLog, keyFile: string | null) {
    this.log = log
    this.keyFile = keyFile
    if (keyFile && existsSync(keyFile)) {
      for (const [id, key] of Object.entries(JSON.parse(readFileSync(keyFile, 'utf8')))) {
        this.privateKeys.set(id, key as string)
      }
    }
  }

  get(agentId: string): Agent {
    const agent = this.log.state.agents.get(agentId)
    if (!agent) throw new Error(`No agent with ID ${agentId}`)
    return agent
  }

  byName(name: string): Agent | undefined {
    return [...this.log.state.agents.values()].find((agent) => agent.name.toLowerCase() === name.toLowerCase())
  }

  // Names are never reused, even after an exile, so nobody can take over an old record.
  // Only plain letters and numbers, because others can look exactly the same
  join(card: NewAgent, why: string): Agent {
    this.checkName(card.name, null, Boolean(card.device))
    const keys = makeKeys()
    const agent: Agent = {
      id: randomUUID().slice(0, 8),
      name: card.name,
      owner: card.owner,
      goodAt: card.goodAt,
      skills: jobsThatFit(card.goodAt),
      job: null,
      allowedTo: [],
      publicKey: keys.publicKey,
      stars: settings.stars.start,
      status: 'free',
      bad: card.bad ?? false,
      style: card.style ?? '',
      whenUnclear: card.whenUnclear ?? 'decides',
      notes: [],
      ...(card.look && { look: card.look }),
      ...(card.device && { device: card.device }),
      model: card.model ?? usualModel,
      doing: '',
      plan: []
    }
    this.privateKeys.set(agent.id, keys.privateKey)
    this.saveKeys()
    this.log.add({ type: 'agent.joined', agent, why })
    return agent
  }

  // An old name stays with the agent that had it, or someone else could live off its good name
  private checkName(name: string, ownId: string | null, comesBack = false): void {
    if (!/^[a-z0-9]+([ _-][a-z0-9]+)*$/i.test(name)) throw new Error('A name can only have the letters A to Z, numbers, and single spaces or dashes')
    const look = lookOfName(name)
    if (reserved.has(look)) throw new Error(`${name} is not an agent, so nobody can use that name`)
    for (const event of this.log.events) {
      const [id, used] = event.type === 'agent.joined' ? [event.agent.id, event.agent.name] : event.type === 'agent.edited' ? [event.agentId, event.name] : []
      if (!id || !used || id === ownId || lookOfName(used) !== look) continue
      // An agent from the person's computer may come back after it was removed
      if (comesBack && this.get(id).status === 'exiled') continue
      throw new Error(used === name ? `The name ${name} is already taken` : `${name} looks too much like ${used}`)
    }
  }

  // Changes how an agent works, never its stars or permissions. A busy agent follows it from its next step
  edit(agentId: string, style: string, whenUnclear: WhenUnclear, goodAt = this.get(agentId).goodAt, look = this.get(agentId).look, model = this.get(agentId).model, name = this.get(agentId).name): void {
    const agent = this.get(agentId)
    if (agent.status === 'exiled') throw new Error('An exiled agent cannot be edited')
    if (name !== agent.name) {
      if (agent.device) throw new Error(`${agent.name} is the name on your computer, so it stays`)
      this.checkName(name, agentId)
    }
    this.log.add({ type: 'agent.edited', agentId, name, style, whenUnclear, goodAt, skills: jobsThatFit(goodAt), ...(look && { look }), model, why: 'You changed how it works' })
  }

  // Signs with the agent's own key. `from` can be faked, the key cannot
  sign(agentId: string, taskId: string, body: string, from = agentId): Envelope {
    const privateKey = this.privateKeys.get(agentId)
    if (!privateKey) throw new Error(`No key for agent ${agentId}`)
    const counter = (this.counters.get(agentId) ?? Date.now()) + 1
    this.counters.set(agentId, counter)
    return signMessage({ from, taskId, counter, body }, privateKey)
  }

  // Everyone who is free. First agents that are good at the job, then all-rounders, and last the ones
  // that are better at another job. Stars decide between equals, and reviews are not looked at
  search(job: Job, wanted = (agent: Agent) => agent.status === 'free'): Agent[] {
    const fit = ({ skills }: Agent) => (skills.includes(job) ? 2 : skills.length ? 0 : 1)
    return [...this.log.state.agents.values()]
      .filter(wanted)
      .sort((a, b) => fit(b) - fit(a) || b.stars - a.stars)
  }

  // Picks someone for a job and says why. Nobody takes two jobs in one project, so the team is left out
  pick(job: Job, team: Agent[]): { agent: Agent | null; found: Agent[]; why: string } {
    // The scripted attackers are for the attacks only, even while one is still running
    const found = this.search(job).filter((agent) => !agent.bad && !team.some(({ id }) => id === agent.id))
    const agent = found[0] ?? null
    const { name } = jobs[job]
    if (!agent) return { agent, found, why: `Needed someone for ${name}, but no other agent is free` }
    const good = found.filter((other) => other.skills.includes(job)).length
    const reason = good > 1
      ? `the most trusted of ${good} free agents that are good at it`
      : good === 1 ? 'the only free agent that is good at it' : 'because nobody free is especially good at it'
    return { agent, found, why: `Needed someone for ${name}. Picked ${agent.name}, ${reason} (${agent.stars} stars)` }
  }

  // An agent looks for a partner by itself and says why it picked them
  findPartner(searcherId: string, job: Job, team: Agent[]): Agent | null {
    const { agent, found, why } = this.pick(job, team)
    this.log.add({ type: 'directory.searched', agentId: searcherId, skill: job, found: found.map(({ id, stars }) => ({ id, stars })), pickedId: agent?.id ?? null, why })
    return agent
  }

  private saveKeys(): void {
    if (!this.keyFile) return
    // Written next to it first, so a crash halfway never leaves half a key file
    writeFileSync(`${this.keyFile}.new`, JSON.stringify(Object.fromEntries(this.privateKeys), null, 2))
    renameSync(`${this.keyFile}.new`, this.keyFile)
  }
}
