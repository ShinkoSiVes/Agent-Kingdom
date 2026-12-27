import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { makeKeys, signMessage, type Envelope } from './identity.ts'
import type { EventLog } from './log.ts'
import { settings } from './settings.ts'
import type { Agent, Skill, WhenUnclear } from './types.ts'

export interface NewAgent {
  name: string
  owner: string
  skills: Skill[]
  allowedTo: string[]
  bad?: boolean
  style?: string
  whenUnclear?: WhenUnclear
}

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

  // Names are never reused, even after an exile, so nobody can take over an old record
  join(card: NewAgent, why: string): Agent {
    if (this.byName(card.name)) throw new Error(`The name ${card.name} is already taken`)
    const keys = makeKeys()
    const agent: Agent = {
      id: randomUUID().slice(0, 8),
      name: card.name,
      owner: card.owner,
      skills: card.skills,
      allowedTo: card.allowedTo,
      publicKey: keys.publicKey,
      stars: settings.stars.start,
      status: 'free',
      bad: card.bad ?? false,
      style: card.style ?? '',
      whenUnclear: card.whenUnclear ?? 'decides',
      doing: '',
      plan: []
    }
    this.privateKeys.set(agent.id, keys.privateKey)
    this.saveKeys()
    this.log.add({ type: 'agent.joined', agent, why })
    return agent
  }

  // Changes how an agent works, never its stars, skills or permissions. A busy agent follows it from its next step
  edit(agentId: string, style: string, whenUnclear: WhenUnclear): void {
    if (this.get(agentId).status === 'exiled') throw new Error('An exiled agent cannot be edited')
    this.log.add({ type: 'agent.edited', agentId, style, whenUnclear, why: 'You changed how it works' })
  }

  // Signs with the agent's own key. `from` can be faked, the key cannot
  sign(agentId: string, taskId: string, body: string, from = agentId): Envelope {
    const privateKey = this.privateKeys.get(agentId)
    if (!privateKey) throw new Error(`No key for agent ${agentId}`)
    const counter = (this.counters.get(agentId) ?? Date.now()) + 1
    this.counters.set(agentId, counter)
    return signMessage({ from, taskId, counter, body }, privateKey)
  }

  // Free agents with the skill, most stars first. Reviews are not looked at
  search(skill: Skill): Agent[] {
    return [...this.log.state.agents.values()]
      .filter((agent) => agent.skills.includes(skill) && agent.status === 'free')
      .sort((a, b) => b.stars - a.stars)
  }

  // An agent looks for a partner by itself and says why it picked them
  findPartner(searcherId: string, skill: Skill): Agent | null {
    const found = this.search(skill).filter((agent) => agent.id !== searcherId)
    const picked = found[0] ?? null
    this.log.add({
      type: 'directory.searched',
      agentId: searcherId,
      skill,
      found: found.map((agent) => ({ id: agent.id, stars: agent.stars })),
      pickedId: picked?.id ?? null,
      why: picked
        ? `Needed the skill "${skill}". Picked ${picked.name}, ${found.length > 1 ? `the most trusted of ${found.length} free agents` : 'the only free agent with it'} (${picked.stars} stars)`
        : `Needed the skill "${skill}", but nobody free has it`
    })
    return picked
  }

  private saveKeys(): void {
    if (this.keyFile) writeFileSync(this.keyFile, JSON.stringify(Object.fromEntries(this.privateKeys), null, 2))
  }
}
