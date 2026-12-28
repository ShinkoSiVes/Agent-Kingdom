import { usualModel } from '../public/claude-models.js'
import { jobs } from './jobs.ts'
import type { Agent, KingdomEvent, Orders, Project, Review, Scroll } from './types.ts'

export interface State {
  agents: Map<string, Agent>
  projects: Map<string, Project>
  scrolls: Map<string, Scroll>
  reviews: Review[]
  orders: Orders
}

export function emptyState(): State {
  return { agents: new Map(), projects: new Map(), scrolls: new Map(), reviews: [], orders: { guard: [], demolisher: { keepCopy: true, waitMinutes: 0 } } }
}

// The only place where state changes. The same events always give the same state
export function applyEvent(state: State, event: KingdomEvent): void {
  switch (event.type) {
    case 'agent.joined':
      // Agents saved before "good at" existed get it from their old skill
      state.agents.set(event.agent.id, { ...event.agent, notes: event.agent.notes ?? [], model: event.agent.model ?? usualModel, goodAt: event.agent.goodAt ?? event.agent.skills.map((job) => jobs[job].name).join(', '), job: null, allowedTo: [] })
      break
    case 'agent.status': {
      const agent = state.agents.get(event.agentId)!
      agent.status = event.status
      if (event.status !== 'working' && event.status !== 'stopped') Object.assign(agent, { job: null, allowedTo: [] })
      break
    }
    case 'job.given': {
      const project = state.projects.get(event.projectId)!
      project.jobs = { ...project.jobs, [event.agentId]: event.job }
      Object.assign(state.agents.get(event.agentId)!, { job: event.job, allowedTo: event.allowedTo })
      break
    }
    case 'agent.edited':
      Object.assign(state.agents.get(event.agentId)!, { ...(event.name && { name: event.name }), style: event.style, whenUnclear: event.whenUnclear, ...(event.goodAt !== undefined && { goodAt: event.goodAt, skills: event.skills }), ...(event.look && { look: event.look }), ...(event.model && { model: event.model }) })
      break
    case 'agent.notes':
      state.agents.get(event.agentId)!.notes = event.notes
      break
    case 'agent.task': {
      const agent = state.agents.get(event.agentId)!
      agent.doing = event.doing
      agent.plan = event.plan
      break
    }
    case 'stars.changed':
      state.agents.get(event.agentId)!.stars = event.stars
      break
    case 'review.posted':
      state.reviews.push(event.review)
      break
    case 'project.opened':
      state.projects.set(event.project.id, structuredClone(event.project))
      break
    case 'project.planned': {
      const project = state.projects.get(event.projectId)!
      project.blueprint = event.blueprint
      project.title = event.blueprint.title
      project.size = event.size
      break
    }
    case 'project.status':
      Object.assign(state.projects.get(event.projectId)!, { status: event.status, kept: event.kept ?? false, ...(event.status === 'demolished' && { tearDownAt: null }) })
      break
    case 'project.doomed':
      state.projects.get(event.projectId)!.tearDownAt = event.tearDownAt
      break
    case 'orders.changed':
      state.orders = event.orders
      break
    case 'part.state':
      state.projects.get(event.projectId)!.parts[event.part] = { agentId: event.agentId, state: event.state }
      break
    case 'scroll.opened':
      state.scrolls.set(event.scroll.id, event.scroll)
      break
    case 'scroll.answered':
      state.scrolls.delete(event.scrollId)
      break
  }
}
