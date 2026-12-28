import { studyTopic } from './agents.ts'
import type { Controls } from './controls.ts'
import type { EventLog } from './log.ts'
import type { Model } from './model.ts'
import type { Registry } from './registry.ts'
import { settings } from './settings.ts'

// Where agents learn to do their job better. Only a person can send one here, and nothing it writes
// down counts until that person has read it and said yes. Studying never gives stars or permissions
export class Library {
  private readonly log: EventLog
  private readonly registry: Registry
  private readonly controls: Controls

  constructor(log: EventLog, registry: Registry, controls: Controls) {
    this.log = log
    this.registry = registry
    this.controls = controls
  }

  // Why this agent cannot study this now, or nothing when it can
  problem(agentId: string, topic: string): string | null {
    const { name, bad, status, notes } = this.registry.get(agentId)
    if (bad || status !== 'free') return `${name} is not free, so it cannot study now`
    if (notes.some((note) => note.topic === topic)) return `${name} already studied this`
    if (notes.length >= settings.maxTopics) return `${name} can remember ${settings.maxTopics} topics. Remove one first`
    return null
  }

  async study(agentId: string, topic: string, model: Model): Promise<void> {
    const problem = this.problem(agentId, topic)
    if (problem) throw new Error(problem)
    const { name } = this.registry.get(agentId)
    this.log.add({ type: 'agent.status', agentId, status: 'studying', why: `You sent it to study: ${topic}` })
    this.log.add({ type: 'agent.task', agentId, doing: 'Studying', plan: [], why: topic })
    let why = 'It is back from the library'
    try {
      const points = await this.controls.step(agentId, (signal) => studyTopic(model, this.registry.get(agentId), topic, signal))
      this.log.add({ type: 'agent.task', agentId, doing: 'Waiting for you to read its notes', plan: [], why: topic })
      const { choice } = await this.controls.askPerson(
        {
          projectId: '',
          agentId,
          kind: 'library-notes',
          title: `What ${name} wrote down`,
          question: `You asked it to study: ${topic}`,
          points,
          fields: [],
          choices: [{ value: 'keep', label: 'Keep these notes' }, { value: 'drop', label: 'Throw them away' }]
        },
        'It may only use its notes if you agree'
      )
      if (choice === 'keep') this.log.add({ type: 'agent.notes', agentId, notes: [...this.registry.get(agentId).notes, { topic, points }], why: `You let it keep its notes about: ${topic}` })
      else why = 'You threw its notes away'
    } catch (error) {
      why = `It came back without notes. ${error instanceof Error ? error.message : ''}`
    }
    this.log.add({ type: 'agent.task', agentId, doing: '', plan: [], why })
    // You may have stopped or removed it in the meantime
    if (this.registry.get(agentId).status === 'studying') this.log.add({ type: 'agent.status', agentId, status: 'free', why })
  }

  forget(agentId: string, topic: string): void {
    const { notes } = this.registry.get(agentId)
    this.log.add({ type: 'agent.notes', agentId, notes: notes.filter((note) => note.topic !== topic), why: `You removed its notes about: ${topic}` })
  }
}
