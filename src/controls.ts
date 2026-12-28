import { randomUUID } from 'node:crypto'
import { readAnswers } from './forms.ts'
import type { EventLog } from './log.ts'
import type { Registry } from './registry.ts'
import type { Blueprint, Scroll } from './types.ts'

export interface Answer {
  choice: string
  answers: { question: string; answer: string }[]
  // The blueprint after a person changed it by hand
  edited: Blueprint | null
}

// Turns a hand edit from the page into a checked blueprint, or throws with the reason
type ReadEdit = (raw: unknown) => Blueprint

// Everything a person can do to the agents: stop, let go, exile, and answer their scrolls
export class Controls {
  private readonly running = new Map<string, AbortController>()
  private readonly waitingForResume = new Map<string, (() => void)[]>()
  private readonly waitingForAnswer = new Map<string, { resolve: (answer: Answer) => void; reject: (error: Error) => void; readEdit?: ReadEdit }>()
  private readonly log: EventLog
  private readonly registry: Registry

  constructor(log: EventLog, registry: Registry) {
    this.log = log
    this.registry = registry
  }

  // Runs one step of an agent's work. STOP cuts it off at once, and RESUME starts that step again
  async step<T>(agentId: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    while (true) {
      await this.untilNotStopped(agentId)
      // Checked here because an agent can also be exiled while it is stopped
      this.notExiled(agentId)
      const controller = new AbortController()
      this.running.set(agentId, controller)
      try {
        const result = await work(controller.signal)
        if (!controller.signal.aborted) return result
      } catch (error) {
        if (!controller.signal.aborted) throw error
      } finally {
        this.running.delete(agentId)
      }
    }
  }

  stop(agentId: string, why = 'You pressed STOP'): void {
    const { status } = this.registry.get(agentId)
    if (!['free', 'working', 'studying'].includes(status)) return
    this.log.add({ type: 'agent.status', agentId, status: 'stopped', why })
    this.running.get(agentId)?.abort()
  }

  // An attacker stays stopped, or it could be hired for real work
  resume(agentId: string): void {
    const { status: before, bad, doing, job } = this.registry.get(agentId)
    if (before !== 'stopped' || bad) return
    const waiting = this.waitingForResume.get(agentId) ?? []
    // Someone who finished their part still belongs to the project until it is over
    const inProject = [...this.log.state.projects.values()].some((project) => ['planning', 'building'].includes(project.status) && project.jobs[agentId])
    const status = job && inProject ? 'working' : doing ? 'studying' : 'free'
    this.log.add({ type: 'agent.status', agentId, status, why: 'You let it carry on' })
    this.waitingForResume.delete(agentId)
    for (const carryOn of waiting) carryOn()
  }

  stopAll(): void {
    for (const agent of this.log.state.agents.values()) this.stop(agent.id, 'You pressed STOP for everyone')
  }

  resumeAll(): void {
    for (const agent of this.log.state.agents.values()) this.resume(agent.id)
  }

  // Only a person can do this, and there is no way back. The history stays in the log
  exile(agentId: string): void {
    if (this.registry.get(agentId).status === 'exiled') return
    this.log.add({ type: 'agent.status', agentId, status: 'exiled', why: 'You removed it. Its key no longer works and its name stays taken' })
    this.running.get(agentId)?.abort()
    for (const carryOn of this.waitingForResume.get(agentId) ?? []) carryOn()
    this.waitingForResume.delete(agentId)
    for (const scroll of [...this.log.state.scrolls.values()].filter((scroll) => scroll.agentId === agentId)) {
      this.log.add({ type: 'scroll.answered', scrollId: scroll.id, choice: 'closed', answers: [], why: 'The agent that asked was removed' })
      this.waitingForAnswer.get(scroll.id)?.reject(new Error(`${this.registry.get(agentId).name} was removed`))
      this.waitingForAnswer.delete(scroll.id)
    }
  }

  // Raises a scroll and waits, for as long as it takes, for a person to choose
  askPerson(scroll: Omit<Scroll, 'id'>, why: string, readEdit?: ReadEdit): Promise<Answer> {
    const id = randomUUID().slice(0, 8)
    return new Promise((resolve, reject) => {
      this.notExiled(scroll.agentId)
      this.waitingForAnswer.set(id, { resolve, reject, readEdit })
      this.log.add({ type: 'scroll.opened', scroll: { ...scroll, id }, why })
    })
  }

  answer(scrollId: string, choice: string, rawAnswers: unknown = {}, rawEdit: unknown = null): void {
    const scroll = this.log.state.scrolls.get(scrollId)
    const waiting = this.waitingForAnswer.get(scrollId)
    if (!scroll || !waiting) throw new Error('That scroll is already closed')
    const picked = scroll.choices.find(({ value }) => value === choice)
    if (!picked) throw new Error(`"${choice}" is not one of the choices`)
    const answers = readAnswers(scroll.fields, rawAnswers)
    // A bad edit throws here, before the scroll closes, so nothing typed is lost
    const edited = choice === 'edit' && rawEdit && waiting.readEdit ? waiting.readEdit(rawEdit) : null
    if (choice === 'edit' && !edited && !answers.length) throw new Error('Say what should change')
    this.waitingForAnswer.delete(scrollId)
    const said = answers.map(({ question, answer }) => `${question} ${answer}`).join(' / ')
    this.log.add({ type: 'scroll.answered', scrollId, choice, answers, why: edited ? 'You edited the blueprint yourself' : `You chose "${picked.label}"${said ? `. ${said}` : ''}` })
    waiting.resolve({ choice, answers, edited })
  }

  private notExiled(agentId: string): void {
    const { name, status } = this.registry.get(agentId)
    if (status === 'exiled') throw new Error(`${name} was removed`)
  }

  private untilNotStopped(agentId: string): Promise<void> {
    if (this.registry.get(agentId).status !== 'stopped') return Promise.resolve()
    return new Promise((resolve) => {
      this.waitingForResume.set(agentId, [...(this.waitingForResume.get(agentId) ?? []), resolve])
    })
  }
}
