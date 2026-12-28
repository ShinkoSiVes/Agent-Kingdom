import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as ai from './agents.ts'
import { changedParts, editBlueprint } from './blueprint.ts'
import type { Controls } from './controls.ts'
import type { CheckOutcome, Guard } from './guard.ts'
import { apiFile } from './host.ts'
import { jobs } from './jobs.ts'
import type { EventLog } from './log.ts'
import { ReplayModel, type Model } from './model.ts'
import { brokenOrders } from './orders.ts'
import { appFiles, type PackWork } from './pack.ts'
import type { Registry } from './registry.ts'
import { settings } from './settings.ts'
import type { Agent, Blueprint, Claim, Field, Job, PartName, Project, RuleResult } from './types.ts'

class Cancelled extends Error {}

const wishField = (label: string): Field => ({ id: 'wish', label, help: 'Only needed if you send it back', type: 'text', options: [] })

// Runs one project from the person's request to a finished building
export class Workshop {
  private readonly log: EventLog
  private readonly registry: Registry
  private readonly guard: Guard
  private readonly controls: Controls
  private readonly folder: string
  // What the person told each agent, for each project
  private readonly talks = new Map<string, string>()

  constructor(log: EventLog, registry: Registry, guard: Guard, controls: Controls, folder: string) {
    this.log = log
    this.registry = registry
    this.guard = guard
    this.controls = controls
    this.folder = folder
  }

  // `needs` are the jobs on top of the usual three, like a backend for saved data
  async run(request: string, model: Model, needs: Job[] = []): Promise<Project> {
    const waiting = { agentId: null, state: 'waiting' as const }
    const project: Project = {
      id: randomUUID().slice(0, 8),
      request,
      title: 'New project',
      size: 'hut',
      needs,
      status: 'planning',
      blueprint: null,
      jobs: {},
      parts: { foundation: waiting, walls: waiting, interior: waiting, ...(needs.includes('backend') && { server: waiting }), ...(needs.includes('deploy') && { package: waiting }) }
    }
    this.log.add({ type: 'project.opened', project, why: 'You asked for it' })

    const team: Agent[] = []
    try {
      this.needAgents(3 + needs.length)
      const analyst = this.hireAnalyst(project.id, team)
      const blueprint = await this.plan(project.id, request, analyst, team, model, needs)
      await this.layFoundation(project.id, analyst, blueprint)
      const code = await this.raiseWalls(project.id, analyst, blueprint, team, model)
      if (blueprint.server) await this.buildServer(project.id, analyst, blueprint, team, model)
      await this.fitInterior(project.id, analyst, blueprint, code, team, model)
      if (needs.includes('deploy')) await this.packApp(project.id, analyst, blueprint, team, model)
      this.log.add({ type: 'project.status', projectId: project.id, status: 'done', why: 'Every part passed and you approved it' })
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      this.log.add({ type: 'project.status', projectId: project.id, status: 'cancelled', why })
    } finally {
      for (const agent of team) this.letGo(agent.id)
    }
    return this.log.state.projects.get(project.id)!
  }

  // Changes the page of a finished building. If it does not work out, the old page stays
  async change(projectId: string, wish: string, model: Model): Promise<void> {
    const project = this.log.state.projects.get(projectId)
    if (project?.status !== 'done' || !project.blueprint) throw new Error('Only a finished building can be changed')
    const { blueprint } = project
    const before = project.parts.interior
    this.log.add({ type: 'project.status', projectId, status: 'building', why: `You asked for a change: ${wish}` })

    const team: Agent[] = []
    let why = 'Your change is in'
    try {
      this.needAgents(2)
      const analyst = this.hireAnalyst(projectId, team)
      this.task(analyst.id, 'Passing on your change', ['Find a front-end agent', 'Pass on your wish', 'Report to you'], wish)
      const [html, code] = await Promise.all([this.load(projectId, 'index.html'), this.load(projectId, 'logic.js')])
      await this.fitInterior(projectId, analyst, blueprint, code, team, model, { html, wish })
    } catch (error) {
      why = `${error instanceof Error ? error.message : String(error)}. The building stays as it was`
      this.log.add({ type: 'part.state', projectId, part: 'interior', agentId: before.agentId, state: before.state, why: 'Back to the old page' })
    } finally {
      this.log.add({ type: 'project.status', projectId, status: 'done', why })
      for (const agent of team) this.letGo(agent.id)
    }
  }

  // Analyst drafts, builder checks, then the person approves it or edits it as often as they like
  private async plan(projectId: string, request: string, analyst: Agent, team: Agent[], model: Model, needs: Job[]): Promise<Blueprint> {
    const steps = ['Write the blueprint', 'Ask a builder to check it', 'Get your approval', 'Lay the foundation', 'Report to you']
    this.task(analyst.id, 'Writing the blueprint', steps, `You asked for: ${request}`)
    const draft = await this.ask(projectId, analyst, (me, talk, signal) => ai.draftBlueprint(model, me, talk, request, needs.includes('backend'), signal))
    let { blueprint } = await this.checkWithBuilder(projectId, analyst, team, model, draft, true)
    let changed: string[] = []
    let objections: string[] = []
    let why = ''

    while (true) {
      const size = needs.length ? 'castle' : blueprint.rules.length >= settings.hallFromRules ? 'hall' : 'hut'
      const reason = needs.length ? `It also needs ${needs.map((job) => jobs[job].name).join(' and ')}, so it becomes a castle` : `${blueprint.rules.length} rules make it a ${size}`
      this.log.add({ type: 'project.planned', projectId, blueprint, size, why: why || reason })
      this.task(analyst.id, 'Waiting for your approval', steps, 'Nothing is built until you approve the blueprint')
      const shown = blueprint
      const { choice, answers, edited } = await this.controls.askPerson(
        {
          projectId,
          agentId: analyst.id,
          kind: 'approve-blueprint',
          title: `Blueprint: ${shown.title}`,
          question: shown.summary,
          fields: [{ id: 'wish', label: 'What should change?', help: '', type: 'text', options: [] }],
          changed,
          objections,
          choices: [
            { value: 'approve', label: 'Approve and build' },
            { value: 'edit', label: 'Edit' },
            { value: 'cancel', label: 'Cancel the project' }
          ]
        },
        changed.length ? 'The changed blueprint is ready for you' : 'The blueprint is ready for you',
        (raw) => editBlueprint(shown, raw)
      )
      if (choice === 'approve') return shown
      if (choice === 'cancel') throw new Cancelled('You cancelled it at the blueprint')

      let next = { blueprint: shown, message: 'The person changed the blueprint by hand. Please check it again.' }
      objections = []
      if (edited) {
        next.blueprint = edited
        why = 'You edited the blueprint'
      } else {
        const wish = answers[0]!.answer
        this.task(analyst.id, 'Changing the blueprint', steps, wish)
        next = await this.ask(projectId, analyst, (me, talk, signal) => ai.reviseBlueprint(model, me, talk, shown, wish, signal))
        why = `You asked for this change: ${wish}`
      }
      // New wording on the page is no concern of the builder, but new rules or functions are
      if (changedParts(shown, next.blueprint).some((part) => /^(rule|function|action):/.test(part))) {
        // An agent may not overrule what you typed yourself, so objections to that come to you
        const checked = await this.checkWithBuilder(projectId, analyst, team, model, next, !edited)
        next.blueprint = checked.blueprint
        objections = checked.objections
      }
      blueprint = next.blueprint
      changed = changedParts(shown, blueprint)
    }
  }

  // The builder reads the blueprint and may disagree. The analyst answers, unless it is the person's own edit
  private async checkWithBuilder(projectId: string, analyst: Agent, team: Agent[], model: Model, draft: ai.Draft, analystAnswers: boolean): Promise<{ blueprint: Blueprint; objections: string[] }> {
    const { plan } = this.registry.get(analyst.id)
    const builder = await this.findAndHire(projectId, analyst, 'code', team)
    this.say(analyst.id, builder.id, projectId, draft.message, 'Handing over the blueprint for a check')
    this.task(builder.id, 'Checking the blueprint', ['Read the blueprint', 'Object if something is wrong'], 'A bad plan is cheaper to fix before building')
    const opinion = await this.ask(projectId, builder, (me, talk, signal) => ai.reviewBlueprint(model, me, talk, draft.blueprint, signal))
    const objections = opinion.objections ?? []
    this.say(builder.id, analyst.id, projectId, opinion.message, objections.length ? `Disagrees: ${objections.join(' ')}` : 'Found no problems')
    this.task(builder.id, 'Waiting for the foundation', opinion.plan ?? [], 'The plan came from the builder itself')
    if (!objections.length || !analystAnswers) return { blueprint: draft.blueprint, objections }

    this.task(analyst.id, "Answering the builder's objections", plan, objections.join(' '))
    const answer = await this.ask(projectId, analyst, (me, talk, signal) => ai.answerObjections(model, me, talk, draft.blueprint, objections, signal))
    this.say(analyst.id, builder.id, projectId, answer.message, 'Answered the objections')
    return { blueprint: answer.blueprint, objections: [] }
  }

  // The foundation is the approved plan and the empty project the others build on
  private async layFoundation(projectId: string, analyst: Agent, blueprint: Blueprint): Promise<Blueprint> {
    this.log.add({ type: 'project.status', projectId, status: 'building', why: 'You approved the blueprint' })
    this.guard.creditBlueprint(analyst.id)
    this.task(analyst.id, 'Laying the foundation', this.registry.get(analyst.id).plan, 'You approved the blueprint')
    this.part(projectId, 'foundation', analyst.id, 'working', 'Setting up the project files')
    await this.save(projectId, 'blueprint.json', JSON.stringify(blueprint, null, 2))
    if (blueprint.server) {
      await this.save(projectId, 'api.js', apiFile)
      await this.save(projectId, 'data.json', JSON.stringify(blueprint.server.start))
    }
    this.part(projectId, 'foundation', analyst.id, 'passed', 'The approved blueprint is saved and the project is set up')
    this.task(analyst.id, 'Standing aside until needed', this.registry.get(analyst.id).plan, 'The foundation is done, so the others can build on it')
    return blueprint
  }

  private async raiseWalls(projectId: string, analyst: Agent, blueprint: Blueprint, team: Agent[], model: Model): Promise<string> {
    const { code } = await this.makePart<ai.CodeWork>(projectId, analyst, team, model, 'code', 'walls', {
      write: (me, talk, earlier, signal) => ai.writeCode(model, me, talk, blueprint, earlier && { code: earlier.work.code, failed: earlier.failed }, signal),
      check: (agentId, work) => this.guard.checkCode(projectId, agentId, blueprint, work.code, work.claims ?? [])
    })
    await this.save(projectId, 'logic.js', code)
    return code
  }

  private async buildServer(projectId: string, analyst: Agent, blueprint: Blueprint, team: Agent[], model: Model): Promise<void> {
    const { code } = await this.makePart<ai.CodeWork>(projectId, analyst, team, model, 'backend', 'server', {
      order: `${blueprint.title} has to save data. Please build its server.`,
      write: (me, talk, earlier, signal) => ai.writeServer(model, me, talk, blueprint, earlier && { code: earlier.work.code, failed: earlier.failed }, signal),
      check: (agentId, work) => this.guard.checkServer(projectId, agentId, blueprint, work.code, work.claims ?? [])
    })
    await this.save(projectId, 'server-logic.js', code)
  }

  // Makes the app ready to run anywhere. Putting it online is left to the person
  private async packApp(projectId: string, analyst: Agent, blueprint: Blueprint, team: Agent[], model: Model): Promise<void> {
    const { dockerfile, guide } = await this.makePart<PackWork & { claims: Claim[]; message: string }>(projectId, analyst, team, model, 'deploy', 'package', {
      order: `${blueprint.title} is finished. Please pack it so it can go online.`,
      write: (me, talk, earlier, signal) => ai.writePackage(model, me, talk, blueprint, earlier, signal),
      check: async (agentId, { dockerfile, guide, claims }) => {
        const files = await appFiles(join(this.folder, projectId), blueprint, { dockerfile: String(dockerfile), guide: String(guide) })
        return this.guard.checkPackage(projectId, agentId, blueprint, files, claims ?? [])
      }
    })
    await this.save(projectId, 'Dockerfile', dockerfile)
    await this.save(projectId, 'README.md', guide)
  }

  // One agent writes, the guard checks, the analyst says what broke, and the agent fixes it
  private async makePart<T extends { message: string }>(projectId: string, analyst: Agent, team: Agent[], model: Model, job: Job, part: PartName, { order, write, check }: {
    order?: string
    write: (me: Agent, talk: string, earlier: { work: T; failed: RuleResult[] } | null, signal: AbortSignal) => Promise<ai.Reply<T>>
    check: (agentId: string, work: T) => Promise<CheckOutcome>
  }): Promise<T> {
    let builder = await this.findAndHire(projectId, analyst, job, team)
    if (order) this.say(analyst.id, builder.id, projectId, order, 'The parts before it are done')
    let earlier: { work: T; failed: RuleResult[] } | null = null
    let fixes = 0
    while (true) {
      const current = builder
      const { plan } = this.registry.get(current.id)
      this.task(current.id, `${earlier ? 'Fixing' : 'Building'} the ${part}`, plan, earlier ? 'The guard found broken rules' : 'The parts before it are done')
      this.part(projectId, part, current.id, 'working', earlier ? 'Fixing what the guard found' : 'Writing it')
      const work: T = await this.ask(projectId, current, (me, talk, signal) => write(me, talk, earlier, signal))
      if (!this.handIn(projectId, current, job, JSON.stringify(work))) throw new Cancelled(`${current.name}'s work was refused`)
      this.say(current.id, analyst.id, projectId, work.message, 'Reporting the work as finished')

      const outcome = await check(current.id, work)
      const broken = outcome.passed ? await this.checkOrders(projectId, current, part, JSON.stringify(work), model) : []
      const passed = outcome.passed && !broken.length
      this.part(projectId, part, current.id, passed ? 'passed' : 'failed', passed ? 'The guard ran every rule' : broken.length ? 'It breaks your orders' : 'The guard found broken rules')
      if (passed) {
        this.task(current.id, '', [], `The ${part} passed`)
        return work
      }

      const failed = broken.length ? broken : outcome.results.filter((result) => !result.passed)
      const told = broken.length ? broken : outcome.told.filter((result) => !result.passed)
      earlier = { work, failed: told }
      this.say(analyst.id, current.id, projectId, `${broken.length ? '' : 'This breaks my rule: '}${told[0]!.text}. ${told[0]!.detail}`, `${failed.length} ${broken.length ? 'of your orders' : 'rules'} failed`)
      if (outcome.lied) {
        builder = await this.findAndHire(projectId, analyst, job, team)
        earlier = null
      }
      if (++fixes > settings.maxFixes) {
        await this.askAboutFailure(projectId, analyst, part, failed)
        fixes = 0
      }
    }
  }

  // Front-end agent makes the page, guard checks it, the person has the final look
  private async fitInterior(projectId: string, analyst: Agent, blueprint: Blueprint, code: string, team: Agent[], model: Model, change: { html: string; wish: string } | null = null): Promise<void> {
    const designer = await this.findAndHire(projectId, analyst, 'front-end', team)
    let plan: string[] = []
    let earlier: { html: string; problem: string } | null = null
    if (change) {
      this.say(analyst.id, designer.id, projectId, `The person wants a change to ${blueprint.title}: ${change.wish}`, 'You asked for a change')
      this.hear(projectId, designer.id, `They looked at the finished page and want this changed: ${change.wish}`)
      earlier = { html: change.html, problem: change.wish }
    } else {
      this.say(analyst.id, designer.id, projectId, `The walls of ${blueprint.title} stand. Please do the interior.`, 'The code passed, so the page can start')
      this.task(designer.id, 'Planning the interior', [], 'Just joined the project')
      const opinion = await this.ask(projectId, designer, (me, talk, signal) => ai.planPage(model, me, talk, blueprint, signal))
      this.say(designer.id, analyst.id, projectId, opinion.message, 'Ready to start on the page')
      plan = opinion.plan ?? []
    }

    let fixes = 0
    while (true) {
      this.task(designer.id, earlier ? 'Reworking the interior' : 'Doing the interior', plan, earlier?.problem ?? 'The plan came from the agent itself')
      this.part(projectId, 'interior', designer.id, 'working', 'Making the page')
      const work = await this.ask(projectId, designer, (me, talk, signal) => ai.writePage(model, me, talk, blueprint, code, earlier, signal))
      if (!this.handIn(projectId, designer, 'front-end', JSON.stringify(work))) throw new Cancelled(`${designer.name}'s work was refused`)
      this.say(designer.id, analyst.id, projectId, work.message, 'Reporting the page as finished')

      const outcome = this.guard.checkPage(projectId, designer.id, blueprint, work.html, work.claims ?? [])
      const broken = outcome.passed ? await this.checkOrders(projectId, designer, 'interior', work.html, model) : []
      if (!outcome.passed || broken.length) {
        const failed = broken.length ? broken : outcome.results.filter((result) => !result.passed)
        this.part(projectId, 'interior', designer.id, 'failed', broken.length ? 'It breaks your orders' : 'The guard found problems on the page')
        this.say(analyst.id, designer.id, projectId, broken.length ? `${failed[0]!.text}. ${failed[0]!.detail}` : `The page is missing something: ${failed[0]!.detail}`, `${failed.length} checks failed`)
        if (outcome.lied) throw new Cancelled(`${designer.name} was sent to the dungeon`)
        earlier = { html: work.html, problem: failed.map((result) => (broken.length ? `${result.text}: ${result.detail}` : result.detail)).join('. ') }
        if (++fixes > settings.maxFixes) {
          await this.askAboutFailure(projectId, analyst, 'interior', failed)
          fixes = 0
        }
        continue
      }

      // A draft until you accept it, so a finished building keeps its old page until then
      await this.save(projectId, 'draft.html', work.html)
      this.part(projectId, 'interior', designer.id, 'passed', 'The guard checked the page')
      this.task(analyst.id, 'Waiting for your final look', this.registry.get(analyst.id).plan, 'Code cannot judge how a page looks, so you do')
      const { choice, answers } = await this.controls.askPerson(
        {
          projectId,
          agentId: analyst.id,
          kind: 'final-look',
          title: `Final look: ${blueprint.title}`,
          question: 'The guard says it works. Does it look right to you?',
          fields: [wishField('What should change on the page?')],
          choices: [
            { value: 'accept', label: 'Finish the building' },
            { value: 'redo', label: 'Redo the interior' },
            { value: 'cancel', label: 'Cancel the project' }
          ]
        },
        'The building is ready for your final look'
      )
      if (choice === 'accept') {
        // A page pays out once, so changing a finished building earns nothing more
        if (!change) this.guard.creditPage(designer.id)
        // Whatever you typed while trying out a new app is cleared, but a changed app keeps its data
        if (blueprint.server && !change) await this.save(projectId, 'data.json', JSON.stringify(blueprint.server.start))
        return this.save(projectId, 'index.html', work.html)
      }
      if (choice === 'cancel') throw new Cancelled('You cancelled it at the final look')
      const wish = answers[0]?.answer
      this.hear(projectId, designer.id, `They looked at your page and sent it back for a redesign. ${wish ? `They said: ${wish}` : 'They did not say why.'}`)
      earlier = { html: work.html, problem: wish ?? 'The person wants a redesign. Give it a clearly different and cleaner layout.' }
    }
  }

  // Your own orders for the guard come after its tests. They can send work back, but never move a star
  private async checkOrders(projectId: string, agent: Agent, part: PartName, work: string, model: Model): Promise<RuleResult[]> {
    const { guard: orders } = this.log.state.orders
    // A recorded run has no answer for orders that were given later
    if (!orders.length || model instanceof ReplayModel) return []
    this.task(agent.id, 'Waiting while the guard reads your orders', this.registry.get(agent.id).plan, 'The tests passed')
    const broken = await this.controls.step(agent.id, (signal) => brokenOrders(model, orders, part, work, signal))
    const why = !broken ? 'The answer could not be read, so check your orders yourself at the final look' : broken.length ? broken.map(({ detail }) => detail).join('. ') : 'Nothing in this part goes against them'
    this.log.add({ type: 'orders.checked', projectId, part, agentId: agent.id, broken: broken ?? [], why })
    return broken ?? []
  }

  private async askAboutFailure(projectId: string, analyst: Agent, part: PartName, failed: RuleResult[]): Promise<void> {
    const { choice } = await this.controls.askPerson(
      {
        projectId,
        agentId: analyst.id,
        kind: 'fix-failed',
        title: `The ${part} ${part === 'walls' ? 'keep' : 'keeps'} failing`,
        question: `Still broken: ${failed.map((result) => `${result.text} (${result.detail})`).join('; ')}`,
        fields: [],
        choices: [
          { value: 'retry', label: 'Let them try again' },
          { value: 'cancel', label: 'Cancel the project' }
        ]
      },
      'The agents are stuck and need you'
    )
    if (choice === 'cancel') throw new Cancelled(`You cancelled it because the ${part} kept failing`)
  }

  // Gets one piece of work from an agent. At any step the agent may open a window it wrote itself.
  // The person's answers go back to it, and the step runs again with what they said
  private async ask<T>(projectId: string, agent: Agent, step: (me: Agent, talk: string, signal: AbortSignal) => Promise<ai.Reply<T>>): Promise<T> {
    const { doing, plan } = this.registry.get(agent.id)
    for (let windows = 0; ; windows++) {
      // Read the agent again each time, so an edit counts from its next step
      const reply = await this.controls.step(agent.id, (signal) => step(this.registry.get(agent.id), this.talks.get(`${projectId}/${agent.id}`) ?? '', signal))
      if (!reply.form) {
        if (reply.assumption) this.log.add({ type: 'agent.said', agentId: agent.id, toId: null, projectId, text: `I decided: ${reply.assumption}`, why: 'Something was unclear and it settled it by itself' })
        return reply.work
      }
      if (windows > settings.maxWindows) throw new Cancelled(`${agent.name} kept asking instead of working`)

      const { title, intro, fields } = reply.form
      this.task(agent.id, 'Waiting for your answer', plan, intro || title)
      const { choice, answers } = await this.controls.askPerson(
        { projectId, agentId: agent.id, kind: 'agent-window', title, question: intro, fields, choices: [{ value: 'send', label: 'Send my answers' }, { value: 'decide', label: 'You decide' }] },
        `${agent.name} wrote this window for you`
      )
      const said = choice === 'send' && answers.length ? answers.map(({ question, answer }) => `You asked: ${question} They answered: ${answer}`).join('\n') : `You asked about "${title}". They left it all to you, so decide.`
      this.hear(projectId, agent.id, said)
      if (windows + 1 >= settings.maxWindows) this.hear(projectId, agent.id, 'No more windows for this step. Hand in the work now.')
      this.task(agent.id, doing, plan, 'You answered its questions')
    }
  }

  private hear(projectId: string, agentId: string, text: string): void {
    const key = `${projectId}/${agentId}`
    this.talks.set(key, `${this.talks.get(key) ?? ''}- ${text}\n`)
  }

  // Work is handed in as a signed message, and the guard checks the signature and the job first
  private handIn(projectId: string, agent: Agent, job: Job, body: string): boolean {
    return this.guard.accept(agent.id, this.registry.sign(agent.id, projectId, body), job)
  }

  // One project takes three different agents, so say it now and not halfway through the work
  needAgents(count: number): void {
    const free = this.registry.search('plan').length
    if (free < count) throw new Cancelled(`This takes ${count} free agents, one for each job, and only ${free} ${free === 1 ? 'is' : 'are'} free. Add an agent, or let a stopped one carry on`)
  }

  private hireAnalyst(projectId: string, team: Agent[]): Agent {
    const { agent, why } = this.registry.pick('plan', team)
    if (!agent) throw new Cancelled(why)
    this.hire(projectId, agent, 'plan', team, why)
    return agent
  }

  // Whoever already has the job keeps it. Otherwise the analyst looks for someone
  private async findAndHire(projectId: string, searcher: Agent, job: Job, team: Agent[]): Promise<Agent> {
    const given = this.log.state.projects.get(projectId)!.jobs
    const already = team.find((agent) => given[agent.id] === job && this.canWork(agent.id))
    if (already) return already
    let found = this.registry.findPartner(searcher.id, job, team)
    while (!found) {
      await this.askForAgent(projectId, searcher, job, team)
      found = this.registry.findPartner(searcher.id, job, team)
    }
    this.hire(projectId, found, job, team, `${searcher.name} picked it for this project`)
    return found
  }

  // Nobody is free, so the project waits for you instead of throwing away what is done
  private async askForAgent(projectId: string, searcher: Agent, job: Job, team: Agent[]): Promise<void> {
    const [stopped] = this.registry.search(job, ({ id, bad, status }) => status === 'stopped' && !bad && !team.some((agent) => agent.id === id))
    const { choice } = await this.controls.askPerson(
      {
        projectId,
        agentId: searcher.id,
        kind: 'need-agent',
        title: `Nobody is free for ${jobs[job].name}`,
        question: stopped ? `You stopped ${stopped.name}. Let it carry on, or add another agent and look again.` : 'Add an agent, then look again.',
        fields: [],
        choices: [
          ...(stopped ? [{ value: 'resume', label: `Let ${stopped.name} carry on` }] : []),
          { value: 'again', label: 'Look again' },
          { value: 'cancel', label: 'Cancel the project' }
        ]
      },
      'The project needs one more agent'
    )
    if (choice === 'cancel') throw new Cancelled(`You cancelled it because nobody was free for ${jobs[job].name}`)
    if (choice === 'resume' && stopped) this.controls.resume(stopped.id)
  }

  private hire(projectId: string, agent: Agent, job: Job, team: Agent[], why: string): void {
    this.log.add({ type: 'agent.status', agentId: agent.id, status: 'working', why: 'Joined the project' })
    this.log.add({ type: 'job.given', projectId, agentId: agent.id, job, allowedTo: jobs[job].allowedTo, why })
    team.push(agent)
  }

  private letGo(agentId: string): void {
    this.task(agentId, '', [], 'The project is over')
    if (this.registry.get(agentId).status === 'working') {
      this.log.add({ type: 'agent.status', agentId, status: 'free', why: 'The project is over' })
    }
  }

  private canWork(agentId: string): boolean {
    const { status } = this.registry.get(agentId)
    return status === 'working' || status === 'stopped'
  }

  private task(agentId: string, doing: string, plan: string[], why: string): void {
    this.log.add({ type: 'agent.task', agentId, doing, plan, why })
  }

  private say(agentId: string, toId: string, projectId: string, text: string, why: string): void {
    this.log.add({ type: 'agent.said', agentId, toId, projectId, text, why })
  }

  private part(projectId: string, part: PartName, agentId: string, state: 'working' | 'passed' | 'failed', why: string): void {
    this.log.add({ type: 'part.state', projectId, part, agentId, state, why })
  }

  private load(projectId: string, name: string): Promise<string> {
    return readFile(join(this.folder, projectId, name), 'utf8')
  }

  private async save(projectId: string, name: string, text: string): Promise<void> {
    await mkdir(join(this.folder, projectId), { recursive: true })
    await writeFile(join(this.folder, projectId, name), text)
  }
}
