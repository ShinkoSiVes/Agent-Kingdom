import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { applyEvent, emptyState, type State } from './state.ts'
import type { KingdomEvent, NewEvent } from './types.ts'

// An append-only list of everything that happened, saved one event per line
export class EventLog {
  readonly events: KingdomEvent[] = []
  readonly state: State = emptyState()
  private readonly listeners = new Set<(event: KingdomEvent) => void>()
  private readonly file: string | null

  // Pass null to keep the log in memory only, which the tests do
  constructor(file: string | null) {
    this.file = file
    if (!file) return
    mkdirSync(dirname(file), { recursive: true })
    if (!existsSync(file)) return
    const saved = readFileSync(file, 'utf8')
    let broken = 0
    for (const line of saved.split('\n')) {
      if (!line.trim()) continue
      // A computer that switches off halfway leaves half a line. One bad line must not lock you out
      try {
        const event = JSON.parse(line) as KingdomEvent
        applyEvent(this.state, event)
        this.events.push(event)
      } catch { broken++ }
    }
    if (broken) console.warn(`Skipped ${broken} line(s) in ${file} that could not be read`)
    if (saved && !saved.endsWith('\n')) appendFileSync(file, '\n')
  }

  add(newEvent: NewEvent): KingdomEvent {
    const event = { ...newEvent, seq: (this.events.at(-1)?.seq ?? 0) + 1, at: new Date().toISOString() } as KingdomEvent
    if (this.file) appendFileSync(this.file, JSON.stringify(event) + '\n')
    this.events.push(event)
    applyEvent(this.state, event)
    for (const listener of this.listeners) listener(event)
    return event
  }

  listen(listener: (event: KingdomEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
