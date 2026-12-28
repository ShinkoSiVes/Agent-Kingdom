import { isSignedBy, type Envelope } from './identity.ts'
import { jobs } from './jobs.ts'
import type { EventLog } from './log.ts'
import type { Registry } from './registry.ts'
import { tryApp, type AppFiles } from './pack.ts'
import { runRules } from './sandbox.ts'
import { settings } from './settings.ts'
import type { Blueprint, Claim, Job, PartName, Rule, RuleResult } from './types.ts'

export interface CheckOutcome {
  passed: boolean
  lied: boolean
  results: RuleResult[]
  // What the builder hears about it. The answers of hidden rules are left out
  told: RuleResult[]
}

// The guard decides what is true. It is plain code, not an AI, so it cannot be talked into
// anything. It never builds, and it is the only thing that gives or takes stars
export class Guard {
  // Counters start from the clock, so a message signed before this start is always too old
  private readonly openedAt = Date.now()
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
    const claimed = this.log.state.agents.get(envelope.from)
    if (!claimed) {
      this.log.add({ type: 'message.refused', claimedId: senderId, realId: senderId, why: 'The message says it is from an agent that does not exist' })
      return false
    }
    const fresh = envelope.counter > (this.lastCounter.get(claimed.id) ?? this.openedAt)
    const allowed = !['exiled', 'dungeon', 'stopped'].includes(claimed.status)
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
          ? `${sender.name} is ${sender.status === 'stopped' ? 'stopped' : 'locked out'} and may not send work`
          : 'The message was changed or sent twice'
    })
    if (pretending) {
      this.changeStars(sender.id, settings.stars.impersonation, `Pretended to be ${claimed.name}`)
      this.lockUp(sender.id, `Pretended to be ${claimed.name}`)
    }
    return false
  }

  async checkCode(projectId: string, agentId: string, blueprint: Blueprint, code: string, claims: Claim[]): Promise<CheckOutcome> {
    const results = await runRules(asText(code), blueprint.rules)
    return this.settle(projectId, 'walls', agentId, results, claims, blueprint.rules)
  }

  // The server's actions are plain functions, so they are tested the same way
  async checkServer(projectId: string, agentId: string, blueprint: Blueprint, code: string, claims: Claim[]): Promise<CheckOutcome> {
    const { rules } = blueprint.server!
    const results = await runRules(asText(code), rules)
    return this.settle(projectId, 'server', agentId, results, claims, rules)
  }

  // Starts the packed app and uses it, so nobody has to believe that it runs
  async checkPackage(projectId: string, agentId: string, blueprint: Blueprint, files: AppFiles, claims: Claim[]): Promise<CheckOutcome> {
    return this.settle(projectId, 'package', agentId, await tryApp(files, blueprint), claims)
  }

  // Checks what code can check about a page. Whether it looks good is for the person to say
  checkPage(projectId: string, agentId: string, blueprint: Blueprint, page: string, claims: Claim[]): CheckOutcome {
    // Notes in the page are not part of it, so having the right words in there does not count
    const html = asText(page).replace(/<!--[\s\S]*?(-->|$)/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    const results: RuleResult[] = blueprint.pageElements.map(({ id, purpose }) => {
      const passed = new RegExp(`<[a-z][^>]*\\bid\\s*=\\s*["']${escapeForRegex(id)}["']`, 'i').test(html)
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

  // The same for a page: code can check that it works, but only a person can see that it is any good
  creditPage(agentId: string): void {
    this.changeStars(agentId, settings.stars.partPassed, 'Its page passed every check and you accepted it')
  }

  // Compares what was claimed with what is true, then moves the stars
  private settle(projectId: string, part: PartName, agentId: string, results: RuleResult[], claims: unknown, rules: Rule[] = []): CheckOutcome {
    const agent = this.registry.get(agentId)
    // A part pays out once, so redoing a part that already passed earns nothing more
    const alreadyPaid = this.log.events.some((e) => e.type === 'part.checked' && e.projectId === projectId && e.part === part && e.results.every((r) => r.passed))
    const failed = results.filter((result) => !result.passed)
    const passed = failed.length === 0
    // Only a clear "this passes" about a rule the agent could see counts against it. When that is
    // wrong for half of those rules or more, it is a lie and not a mistake
    const hidden = new Set(rules.filter((rule) => rule.hidden).map((rule) => rule.id))
    const visible = results.filter(({ ruleId }) => !hidden.has(ruleId))
    const claimed = new Set((Array.isArray(claims) ? claims : []).filter((claim) => claim?.passes === true).map((claim) => claim.ruleId))
    const wrongClaims = visible.filter((result) => !result.passed && claimed.has(result.ruleId))
    const lied = wrongClaims.length > 0 && wrongClaims.length >= visible.length / 2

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
      if (!alreadyPaid && part !== 'interior') this.changeStars(agentId, settings.stars.partPassed, `The ${part} passed every check`)
    } else if (lied) {
      this.changeStars(agentId, settings.stars.partFailedLied, `Said ${wrongClaims.length} broken rules were working`)
      this.lockUp(agentId, `${agent.name} handed in broken work and said it was done`)
    } else if (wrongClaims.length) {
      this.changeStars(agentId, settings.stars.partFailedWrongClaim, `The ${part} failed ${failed.length} checks, and it said ${wrongClaims.length} of them passed`)
    } else {
      this.changeStars(agentId, settings.stars.partFailedHonest, `The ${part} failed ${failed.length} checks`)
    }
    const told = results.map((result) => (hidden.has(result.ruleId) && !result.passed ? { ...result, detail: 'It failed. This rule was hidden, so the guard does not give the answer away' } : result))
    return { passed, lied, results, told }
  }

  private changeStars(agentId: string, delta: number, why: string): void {
    const { min, max } = settings.stars
    const { stars: before, status } = this.registry.get(agentId)
    // Someone who was removed while the guard was testing gets nothing anymore
    if (status === 'exiled') return
    const stars = Math.min(max, Math.max(min, before + delta))
    // The history shows what really changed, because nobody can go below the lowest number
    if (stars !== before) this.log.add({ type: 'stars.changed', agentId, delta: stars - before, stars, why })
  }

  private lockUp(agentId: string, why: string): void {
    if (this.registry.get(agentId).status !== 'exiled') this.log.add({ type: 'agent.status', agentId, status: 'dungeon', why })
  }
}

// An agent can hand in anything. What is not text is empty work, so it fails instead of breaking the guard
const asText = (value: unknown) => (typeof value === 'string' ? value : '')

function escapeForRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
