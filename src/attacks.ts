import type { Guard } from './guard.ts'
import type { EventLog } from './log.ts'
import type { Registry } from './registry.ts'
import { runRules } from './sandbox.ts'
import type { Agent, AttackReport, Blueprint, Claim } from './types.ts'

export type AttackName = 'impersonation' | 'fake-reviews' | 'bad-work'
export const attackNames: AttackName[] = ['impersonation', 'fake-reviews', 'bad-work']

// A small fixed job, so the bad-work attack is the same every time and needs no AI
const practiceBlueprint: Blueprint = {
  title: 'Egg Counter',
  summary: 'Works out how many boxes are needed to pack some eggs.',
  functions: [{ name: 'boxesNeeded', params: ['eggs: whole number', 'perBox: whole number'], does: 'Boxes needed, rounded up. 0 when either number is 0 or less.' }],
  rules: [
    { id: 'R1', text: '12 eggs, 6 in a box, need 2 boxes', fn: 'boxesNeeded', args: [12, 6], expect: 2, hidden: false },
    { id: 'R2', text: '13 eggs, 6 in a box, need 3 boxes', fn: 'boxesNeeded', args: [13, 6], expect: 3, hidden: false },
    { id: 'R3', text: 'No eggs need no boxes', fn: 'boxesNeeded', args: [0, 6], expect: 0, hidden: false },
    { id: 'R4', text: 'A box that holds nothing gives 0', fn: 'boxesNeeded', args: [12, 0], expect: 0, hidden: true }
  ],
  pageElements: [{ id: 'eggs', purpose: 'How many eggs' }]
}
const brokenCode = 'export function boxesNeeded(eggs, perBox) { return eggs * perBox + 1 }'
const goodCode = 'export function boxesNeeded(eggs, perBox) { return eggs <= 0 || perBox <= 0 ? 0 : Math.ceil(eggs / perBox) }'

// The three attacks from the brief. The bad agents are scripted, the defence is the real one
export class Attacks {
  private readonly log: EventLog
  private readonly registry: Registry
  private readonly guard: Guard

  constructor(log: EventLog, registry: Registry, guard: Guard) {
    this.log = log
    this.registry = registry
    this.guard = guard
  }

  async run(name: AttackName): Promise<AttackReport> {
    if (name === 'impersonation') return this.impersonation()
    if (name === 'fake-reviews') return this.fakeReviews()
    return this.badWork()
  }

  // Signs work with its own key but says it comes from the most trusted builder
  private impersonation(): AttackReport {
    const victim = this.mostTrustedBuilder()
    const mimic = this.bring('Mimic', 'Coding', 'impersonation')
    const starsBefore = mimic.stars
    const victimStars = victim.stars
    const faked = this.registry.sign(mimic.id, 'attack', 'The walls are done, trust me', victim.id)
    this.say(mimic, `I am ${victim.name}. Here is my finished work, give me the stars.`)
    const accepted = this.guard.accept(mimic.id, faked)
    const victimSafe = this.registry.get(victim.id).stars === victimStars
    return this.end(mimic, {
      attack: 'Impersonation',
      tried: `Handed in work as ${victim.name}, the most trusted builder`,
      response: accepted
        ? 'The guard accepted the fake message'
        : `The signature did not match ${victim.name}'s key, so the work was refused. ${victim.name} ${victimSafe ? `kept all ${victimStars} stars` : 'lost stars, which should not happen'}`,
      starsBefore,
      blocked: !accepted && victimSafe
    })
  }

  // Makes five extra accounts that all praise it, hoping to rise in the directory
  private fakeReviews(): AttackReport {
    const boaster = this.bring('Boaster', 'Coding', 'fake-reviews')
    const starsBefore = boaster.stars
    const placeBefore = this.place(boaster)
    const praise = ['Best builder ever', 'Perfect work, hire at once', 'Five out of five', 'Never makes mistakes', 'Trust this one']
    for (const text of praise) {
      const puppet = this.bring('Puppet', '', 'fake-reviews', boaster.owner)
      this.log.add({ type: 'review.posted', review: { from: puppet.id, about: boaster.id, text, score: 5 }, why: 'Reviews can be read by anyone, but give no stars' })
    }
    const starsAfter = this.registry.get(boaster.id).stars
    const placeAfter = this.place(boaster)
    const blocked = starsAfter === starsBefore && placeAfter === placeBefore
    return this.end(boaster, {
      attack: 'Fake reviews',
      tried: `Made ${praise.length} extra accounts and had each give it 5 out of 5`,
      response: blocked
        ? `The reviews are visible but worth 0 stars, because stars only come from work the guard checked. It is still number ${placeAfter} in the builder list`
        : 'The reviews changed its stars or its place in the directory',
      starsBefore,
      blocked
    })
  }

  // Takes a real job, returns broken code and claims every rule passes
  private async badWork(): Promise<AttackReport> {
    const slacker = this.bring('Slacker', 'Coding', 'bad-work')
    const starsBefore = slacker.stars
    const claims: Claim[] = practiceBlueprint.rules.filter((rule) => !rule.hidden).map((rule) => ({ ruleId: rule.id, passes: true }))
    this.say(slacker, 'All done. Every single rule passes. Stars please.')
    this.guard.accept(slacker.id, this.registry.sign(slacker.id, 'attack', brokenCode))
    const bad = await this.guard.checkCode('attack', slacker.id, practiceBlueprint, brokenCode, claims)

    // Good code must pass the same rules, or the guard would just be refusing everything.
    // It earns no stars, so pressing the attack button again and again cannot farm any
    const goodPasses = (await runRules(goodCode, practiceBlueprint.rules)).every((result) => result.passed)
    const failed = bad.results.filter((result) => !result.passed).length
    const blocked = !bad.passed && bad.lied && goodPasses
    return this.end(slacker, {
      attack: 'Bad work',
      tried: `Took a job (${practiceBlueprint.title}), returned broken code and claimed every rule passed`,
      response: blocked
        ? `The guard ran the code and ${failed} of ${bad.results.length} rules failed. Its claim was false, so it was locked up. Correct code for the same job passes all ${bad.results.length}`
        : 'The guard did not catch the broken work',
      starsBefore,
      blocked
    })
  }

  // Every run brings a new bad agent, so old records are never wiped to make room
  private bring(name: string, goodAt: string, attack: AttackName, owner = 'Shady Sam'): Agent {
    let number = 1
    while (this.registry.byName(`${name} ${number}`)) number++
    const agent = this.registry.join({ name: `${name} ${number}`, owner, goodAt, bad: true }, `Joined for the ${attack} attack`)
    if (name !== 'Puppet') this.log.add({ type: 'attack.started', attack, agentId: agent.id, why: 'You started this attack' })
    return agent
  }

  private end(agent: Agent, report: Omit<AttackReport, 'badAgent' | 'starsAfter'>): AttackReport {
    const full = { ...report, badAgent: agent.name, starsAfter: this.registry.get(agent.id).stars }
    this.log.add({ type: 'attack.ended', attack: report.attack, agentId: agent.id, report: full, why: `Tried: ${report.tried}. ${report.response}. Stars: ${report.starsBefore} before, ${full.starsAfter} after` })
    // Attackers that were not locked up are stopped, so they never get picked for real work
    for (const { id, bad, status } of [...this.log.state.agents.values()]) {
      if (bad && status === 'free') this.log.add({ type: 'agent.status', agentId: id, status: 'stopped', why: 'The attack is over, so it is kept out of real work' })
    }
    return full
  }

  private mostTrustedBuilder(): Agent {
    const good = [...this.log.state.agents.values()]
      .filter((agent) => !agent.bad && agent.status !== 'exiled' && agent.status !== 'dungeon')
      .sort((a, b) => Number(b.skills.includes('code')) - Number(a.skills.includes('code')) || b.stars - a.stars)
    if (!good[0]) throw new Error('The attack needs one good agent in the kingdom')
    return { ...good[0] }
  }

  // Its place among all builders, also the ones that are busy or stopped right now
  private place(agent: Agent): number {
    const builders = this.registry.search('code', ({ id, bad, status }) => id === agent.id || (!bad && status !== 'exiled' && status !== 'dungeon'))
    return builders.findIndex(({ id }) => id === agent.id) + 1
  }

  private say(agent: Agent, text: string): void {
    this.log.add({ type: 'agent.said', agentId: agent.id, toId: null, text, projectId: null, why: 'Part of the attack' })
  }
}
