import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Attacks } from './attacks.ts'
import { Controls } from './controls.ts'
import { Guard } from './guard.ts'
import { EventLog } from './log.ts'
import { Registry, type NewAgent } from './registry.ts'
import { Workshop } from './workshop.ts'

const citizens: NewAgent[] = [
  { name: 'Archie', owner: 'Mara Quill', skills: ['plan'], whenUnclear: 'asks', style: 'Careful and exact. Prefers a small plan that surely works.', allowedTo: ['Write blueprints', 'Pick partners', 'Raise scrolls'] },
  { name: 'Brick', owner: 'Tomas Reed', skills: ['code'], whenUnclear: 'decides', style: 'Blunt and practical. Says so when a plan does not add up.', allowedTo: ['Write code', 'Object to a blueprint'] },
  { name: 'Pixel', owner: 'Ines Vale', skills: ['front-end'], whenUnclear: 'decides', style: 'Tidy and calm. Likes generous spacing and clear labels.', allowedTo: ['Make pages'] }
]

// Puts all the parts together. Pass null to keep everything in memory
export function openKingdom(dataFolder: string | null) {
  if (dataFolder) mkdirSync(dataFolder, { recursive: true })
  const at = (name: string) => (dataFolder ? join(dataFolder, name) : null)
  const log = new EventLog(at('events.jsonl'))
  const registry = new Registry(log, at('keys.json'))
  const guard = new Guard(log, registry)
  const controls = new Controls(log, registry)

  for (const citizen of citizens) {
    if (!registry.byName(citizen.name)) registry.join(citizen, 'One of the first citizens')
  }
  tidyAfterRestart(log)

  return {
    log,
    registry,
    guard,
    controls,
    attacks: new Attacks(log, registry, guard),
    workshop: new Workshop(log, registry, guard, controls, at('projects') ?? '')
  }
}

export type Kingdom = ReturnType<typeof openKingdom>

// Work that was running when the server closed cannot carry on, so close it honestly
function tidyAfterRestart(log: EventLog): void {
  const why = 'The server was restarted'
  for (const scroll of [...log.state.scrolls.values()]) log.add({ type: 'scroll.answered', scrollId: scroll.id, choice: 'closed', answers: [], why })
  for (const project of log.state.projects.values()) {
    if (project.status === 'planning' || project.status === 'building') {
      // A finished building that was being changed keeps standing
      const stood = log.events.some((event) => event.type === 'project.status' && event.projectId === project.id && event.status === 'done')
      log.add({ type: 'project.status', projectId: project.id, status: stood ? 'done' : 'cancelled', why })
    }
  }
  for (const agent of log.state.agents.values()) {
    if (agent.doing) log.add({ type: 'agent.task', agentId: agent.id, doing: '', plan: [], why })
    if (agent.status === 'working') log.add({ type: 'agent.status', agentId: agent.id, status: 'free', why })
  }
}
