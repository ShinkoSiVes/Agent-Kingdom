import { isSignedBy, type Envelope } from './identity.ts'
import { jobs } from './jobs.ts'
import type { EventLog } from './log.ts'
import type { Registry } from './registry.ts'
import { tryApp, type AppFiles } from './pack.ts'
import { runRules } from './sandbox.ts'
import { settings } from './settings.ts'
import type { Blueprint, Claim, Job, PartName, RuleResult } from './types.ts'

export interface CheckOutcome {
  passed: boolean
  lied: boolean
  results: RuleResult[]
}

// The guard decides what is true. It is plain code, not an AI, so it cannot be talked into
// anything. It never builds, and it is the only thing that gives or takes stars
export class Guard {
  private readonly lastCounter = new Map<string, number>()
  private readonly log: EventLog
  private readonly registry: Registry

  constructor(log: EventLog, registry: Registry) {
    this.log = log
    this.registry = registry
  }

  // Checks who really sent a message. `senderId` is the agent on the line, `from` is who it says it is.
  // With `needs`, the sender must also have been given that job in that project
  accept(senderId: string, envelope: Envelope, needs?: Job): boolean {
    const claimed = this.registry.get(envelope.from)
    const fresh = envelope.counter > (this.lastCounter.get(claimed.id) ?? 0)
    const allowed = claimed.status !== 'exiled' && claimed.status !== 'dungeon'
    if (allowed && fresh && isSignedBy(envelope, claimed.publicKey)) {
      this.lastCounter.set(claimed.id, envelope.counter)
      if (!needs || this.log.state.projects.get(envelope.taskId)?.jobs?.[claimed.id] === needs) return true
      this.log.add({ type: 'message.refused', claimedId: claimed.id, realId: senderId, why: `${claimed.name} was not given the job of ${jobs[needs].name} in this project, so its work is not taken` })
      return false
    }

    const sender = this.registry.get(senderId)
    const pretending = claimed.id !== sender.id
    this.log.add({
      type: 'message.refused',
      claimedId: claimed.id,
      realId: sender.id,
      why: pretending
        ? `The message says it is from ${claimed.name}, but the signature does not match ${claimed.name}'s key. It came from ${sender.name}`
        : !allowed
          ? `${sender.name} is locked out and may not send work`
          : 'The message was changed or sent twice'
    })
    if (pretending) {
      this.changeStars(sender.id, settings.stars.impersonation, `Pretended to be ${claimed.name}`)
      this.lockUp(sender.id, `Pretended to be ${claimed.name}`)
    }
    return false
  }

  async checkCode(projectId: string, agentId: string, blueprint: Blueprint, code: string, claims: Claim[]): Promise<CheckOutcome> {
    const results = await runRules(code, blueprint.rules)
    return this.settle(projectId, 'walls', agentId, results, claims)
  }

  // The server's actions are plain functions, so they are tested the same way
  async checkServer(projectId: string, agentId: string, blueprint: Blueprint, code: string, claims: Claim[]): Promise<CheckOutcome> {
    const results = await runRules(code, blueprint.server!.rules)
    return this.settle(projectId, 'server', agentId, results, claims)
  }

  // Starts the packed app and uses it, so nobody has to believe that it runs
  async checkPackage(projectId: string, agentId: string, blueprint: Blueprint, files: AppFiles, claims: Claim[]): Promise<CheckOutcome> {
    return this.settle(projectId, 'package', agentId, await tryApp(files, blueprint), claims)
  }

  // Checks what code can check about a page. Whether it looks good is for the person to say
  checkPage(projectId: string, agentId: string, blueprint: Blueprint, html: string, claims: Claim[]): CheckOutcome {
    const results: RuleResult[] = blueprint.pageElements.map(({ id, purpose }) => {
      const passed = new RegExp(`\\bid\\s*=\\s*["']${escapeForRegex(id)}["']`).test(html)
      return { ruleId: id, text: purpose, passed, detail: passed ? 'Found on the page' : `Nothing on the page has the ID "${id}"` }
    })
    const usesLogic = /from\s*["']\.\/logic\.js["']/.test(html)
    results.push({
      ruleId: 'uses-logic',
      text: "The page uses the builder's code",
      passed: usesLogic,
      detail: usesLogic ? 'It loads logic.js' : 'It does not load logic.js'
    })
    if (blueprint.server) {
      const usesServer = /from\s*["']\.\/api\.js["']/.test(html)
      results.push({ ruleId: 'uses-server', text: 'The page uses the server', passed: usesServer, detail: usesServer ? 'It loads api.js' : 'It does not load api.js, so nothing would be saved' })
    }
    const outside = /(?:src|href)\s*=\s*["'](?:https?:)?\/\/|\bfetch\s*\(|XMLHttpRequest|WebSocket/i.test(html)
    results.push({
      ruleId: 'stays-inside',
      text: 'The page contacts nothing outside the kingdom',
      passed: !outside,
      detail: outside ? 'It tries to reach another address' : 'No outside addresses'
    })
    return this.settle(projectId, 'interior', agentId, results, claims)
  }

  // Only a person can judge a plan, so the stars for it follow the person's approval
  creditBlueprint(agentId: string): void {
    this.changeStars(agentId, settings.stars.blueprintApproved, 'You approved its blueprint')
  }

  // Compares what was claimed with what is true, then moves the stars
  private settle(projectId: string, part: PartName, agentId: string, results: RuleResult[], claims: Claim[]): CheckOutcome {
    const agent = this.registry.get(agentId)
    // A part pays out once, so redoing a part that already passed earns nothing more
    const alreadyPaid = this.log.events.some((e) => e.type === 'part.checked' && e.projectId === projectId && e.part === part && e.results.every((r) => r.passed))
    const failed = results.filter((result) => !result.passed)
    const passed = failed.length === 0
    // Only a claim about a rule the agent could see and that failed counts as a lie
    const wrongClaims = failed.filter((result) => claims.some((claim) => claim.ruleId === result.ruleId && claim.passes))
    const lied = wrongClaims.length > 0 && wrongClaims.length >= results.length / 2

    this.log.add({
      type: 'part.checked',
      projectId,
      part,
      agentId,
      results,
      lied,
      why: passed ? `All ${results.length} checks passed` : `${failed.length} of ${results.length} checks failed`
    })
    if (passed) {
      if (!alreadyPaid) this.changeStars(agentId, settings.stars.partPassed, `The ${part} passed every check`)
    } else if (lied) {
      this.changeStars(agentId, settings.stars.partFailedLied, `Said ${wrongClaims.length} broken rules were working`)
      this.lockUp(agentId, `${agent.name} handed in broken work and said it was done`)
    } else {
      this.changeStars(agentId, settings.stars.partFailedHonest, `The ${part} failed ${failed.length} checks`)
    }
    return { passed, lied, results }
  }

  private changeStars(agentId: string, delta: number, why: string): void {
    const { min, max } = settings.stars
    const before = this.registry.get(agentId).stars
    const stars = Math.min(max, Math.max(min, before + delta))
    // The history shows what really changed, because nobody can go below the lowest number
    if (stars !== before) this.log.add({ type: 'stars.changed', agentId, delta: stars - before, stars, why })
  }

  private lockUp(agentId: string, why: string): void {
    this.log.add({ type: 'agent.status', agentId, status: 'dungeon', why })
  }
}

function escapeForRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
