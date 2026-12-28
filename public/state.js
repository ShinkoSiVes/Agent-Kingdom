import { usualModel } from './claude-models.js'

// The browser's own copy of the kingdom, rebuilt from the same events the server writes
export const state = { agents: new Map(), projects: new Map(), scrolls: new Map(), reviews: [], checks: new Map(), orders: { guard: [], demolisher: { keepCopy: true, waitMinutes: 0 } } }

export const jobNames = { plan: 'Planning', code: 'Coding', 'front-end': 'Making pages', backend: 'Building the server', deploy: 'Packing the app' }

export function applyEvent(event) {
  const agent = state.agents.get(event.agentId)
  const project = state.projects.get(event.projectId)
  switch (event.type) {
    case 'agent.joined': state.agents.set(event.agent.id, { ...event.agent, notes: event.agent.notes ?? [], model: event.agent.model ?? usualModel, goodAt: event.agent.goodAt ?? event.agent.skills.map((job) => jobNames[job]).join(', '), job: null, allowedTo: [] }); break
    case 'agent.status':
      agent.status = event.status
      if (!['working', 'stopped'].includes(event.status)) Object.assign(agent, { job: null, allowedTo: [] })
      break
    case 'job.given': Object.assign(agent, { job: event.job, allowedTo: event.allowedTo }); break
    case 'agent.edited': Object.assign(agent, { ...(event.name && { name: event.name }), style: event.style, whenUnclear: event.whenUnclear, ...(event.goodAt !== undefined && { goodAt: event.goodAt, skills: event.skills }), ...(event.look && { look: event.look }), ...(event.model && { model: event.model }) }); break
    case 'agent.notes': agent.notes = event.notes; break
    case 'agent.task': agent.doing = event.doing; agent.plan = event.plan; agent.doingWhy = event.why; break
    case 'stars.changed': agent.stars = event.stars; agent.starsWhy = event.why; break
    case 'review.posted': state.reviews.push(event.review); break
    case 'project.opened': state.projects.set(event.project.id, structuredClone(event.project)); break
    case 'project.planned': Object.assign(project, { blueprint: event.blueprint, title: event.blueprint.title, size: event.size }); break
    case 'project.status': Object.assign(project, { status: event.status, kept: event.kept ?? false, ...(event.status === 'demolished' && { tearDownAt: null }) }); break
    case 'project.doomed': project.tearDownAt = event.tearDownAt; break
    case 'orders.changed': state.orders = event.orders; break
    case 'part.state': project.parts[event.part] = { agentId: event.agentId, state: event.state }; break
    case 'part.checked': state.checks.set(`${event.projectId}/${event.part}`, event.results); break
    case 'scroll.opened': state.scrolls.set(event.scroll.id, event.scroll); break
    case 'scroll.answered': state.scrolls.delete(event.scrollId); break
  }
}

// The moment the demolisher comes, on your own clock
export const clockTime = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

const nameOf = (id) => state.agents.get(id)?.name ?? 'Someone'

// One plain sentence per event, or null when it is too small to mention
const partWords = { walls: 'code', interior: 'page', server: 'server', package: 'packed app' }

export function describe(event) {
  const project = state.projects.get(event.projectId)
  const who = nameOf(event.agentId ?? event.scroll?.agentId)
  switch (event.type) {
    case 'agent.joined': return { text: `${event.agent.name} joined the kingdom`, tone: '' }
    // Lines that only repeat the one next to them are left out. The full record is in the log file
    case 'agent.status': return ['Joined the project', 'The project is over'].includes(event.why) || state.agents.get(event.agentId).bad && event.status === 'stopped' ? null : {
      working: { text: `${who} started working`, tone: '' },
      studying: { text: `${who} went to the library`, tone: 'you' },
      free: { text: `${who} is free again`, tone: '' },
      stopped: { text: `${who} was stopped`, tone: 'you' },
      dungeon: { text: `${who} was sent to the dungeon`, tone: 'trouble' },
      exiled: { text: `${who} was removed`, tone: 'you' }
    }[event.status]
    case 'job.given': return { text: `${who} got a job: ${jobNames[event.job].toLowerCase()}`, tone: '' }
    case 'agent.task': return event.doing && !/^(Waiting|Standing)/.test(event.doing) ? { text: `${who}: ${event.doing}`, tone: '' } : null
    case 'agent.notes': return { text: `You changed what ${who} knows`, tone: 'you' }
    case 'agent.edited': return { text: `You edited ${who}`, tone: 'you' }
    case 'agent.said': return { text: `${who}${event.toId ? ` to ${nameOf(event.toId)}` : ''}: “${event.text}”`, tone: '' }
    case 'stars.changed': return { text: `${who} ${event.delta > 0 ? 'gained' : 'lost'} ${Math.abs(event.delta)} stars, now ${event.stars}`, tone: event.delta > 0 ? 'good' : 'trouble' }
    case 'directory.searched': return { text: `${who} searched the directory`, tone: '' }
    case 'message.refused': return { text: `The guard refused a message from ${nameOf(event.realId)}`, tone: 'trouble' }
    case 'review.posted': return { text: `${nameOf(event.review.from)} reviewed ${nameOf(event.review.about)}: “${event.review.text}”`, tone: '' }
    case 'request.checked': return {
      ready: { text: 'Your request can be built', tone: 'good' },
      hire: { text: 'Your request needs another agent', tone: 'you' },
      limit: { text: 'Part of your request cannot be built here', tone: 'trouble' },
      vague: { text: 'Your request needs more detail', tone: 'you' }
    }[event.verdict]
    case 'project.opened': return { text: 'You gave the kingdom a new project', tone: 'you' }
    case 'project.planned': return { text: `The blueprint for ${event.blueprint.title} is drawn`, tone: '' }
    case 'project.status': return {
      building: { text: 'Building started', tone: '' },
      done: { text: 'The building is finished', tone: 'good' },
      cancelled: { text: 'The project was cancelled', tone: 'trouble' },
      demolished: { text: `${project?.title ?? 'A building'} was torn down`, tone: 'you' }
    }[event.status] ?? null
    case 'part.state': return event.part === 'foundation' && event.state === 'passed' ? { text: 'The foundation is done', tone: 'good' } : null
    case 'part.checked': return { text: `The guard ${event.results.every((r) => r.passed) ? 'passed' : 'failed'} ${who}'s ${partWords[event.part] ?? 'work'}`, tone: event.results.every((r) => r.passed) ? 'good' : 'trouble' }
    case 'project.doomed': return { text: event.tearDownAt ? `${project.title} comes down at ${clockTime(event.tearDownAt)}` : `${project.title} stays`, tone: 'you' }
    case 'orders.changed': return { text: 'You gave new orders', tone: 'you' }
    case 'orders.checked': return event.broken.length ? { text: `The guard sent ${who}'s ${partWords[event.part] ?? 'work'} back: it breaks your orders`, tone: 'trouble' } : { text: `The guard checked your orders on the ${partWords[event.part] ?? 'work'}`, tone: 'good' }
    case 'scroll.opened': return { text: `${who} needs a decision from you`, tone: 'you' }
    case 'scroll.answered': return { text: 'The scroll was answered', tone: 'you' }
    case 'attack.started': return { text: `${who} started an attack`, tone: 'trouble' }
    case 'attack.ended': return { text: `${event.report.attack}: ${event.report.blocked ? 'blocked' : 'got through'}`, tone: event.report.blocked ? 'good' : 'trouble' }
  }
  return null
}
