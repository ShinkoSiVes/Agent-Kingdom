import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { isLook, lookOf } from '../public/looks.js'
import { attackNames } from '../src/attacks.ts'
import { openKingdom } from '../src/kingdom.ts'
import type { Ask, Model } from '../src/model.ts'
import { runRules } from '../src/sandbox.ts'
import { settings } from '../src/settings.ts'
import { readForm } from '../src/forms.ts'
import type { Rule, Scroll } from '../src/types.ts'

const rule = (args: unknown[], expect: unknown): Rule => ({ id: 'R1', text: 'adds', fn: 'add', args, expect, hidden: false })

// A stand-in for the AI that answers from a list, so tests are fast and always the same
class ScriptedModel implements Model {
  readonly label = 'test'
  readonly steps: string[] = []
  readonly prompts: Ask[] = []
  private readonly answers: Record<string, unknown[]>
  constructor(answers: Record<string, unknown[]>) {
    this.answers = answers
  }
  async ask(question: Ask): Promise<string> {
    const { step, signal } = question
    await new Promise((resolve) => setTimeout(resolve, 20))
    signal.throwIfAborted()
    this.steps.push(step)
    this.prompts.push(question)
    const list = this.answers[step]!
    return JSON.stringify(list.length > 1 ? list.shift() : list[0])
  }
}

const blueprint = {
  title: 'Adder', summary: 'Adds', message: 'Here',
  functions: [{ name: 'add', params: ['a', 'b'], does: 'adds' }],
  rules: [[1, 2, 3], [0, 0, 0], [5, 5, 10], [-1, 1, 0]].map(([a, b, sum], i) => ({ ...rule([a, b], sum), id: `R${i + 1}`, hidden: i === 3 })),
  pageElements: [{ id: 'sum', purpose: 'The sum' }]
}
const goodCode = { code: 'export const add = (a, b) => a + b', claims: [], message: 'Done' }
const goodPage = { html: `<p id="sum"></p><script type="module">import { add } from './logic.js'</script>`, claims: [], message: 'Done' }
const answers = (extra: Record<string, unknown[]> = {}) => ({
  'draft-blueprint': [blueprint], 'review-blueprint': [{ objections: [], plan: ['Build'], message: 'Fine' }],
  'answer-objections': [blueprint], 'write-code': [goodCode], 'plan-page': [{ objections: [], plan: ['Draw'], message: 'Ok' }],
  'write-page': [goodPage], ...extra
})

// A kingdom whose scrolls are answered at once with the first choice
function testKingdom() {
  const kingdom = openKingdom(null)
  kingdom.workshop['save'] = async () => {}
  kingdom.log.listen((event) => {
    if (event.type === 'scroll.opened') setImmediate(() => kingdom.controls.answer(event.scroll.id, event.scroll.choices[0]!.value))
  })
  return { ...kingdom, agent: (name: string) => kingdom.registry.byName(name)! }
}

for (const name of attackNames) {
  test(`the ${name} attack is blocked`, async () => {
    assert.equal((await openKingdom(null).attacks.run(name)).blocked, true)
  })
}

test('repeating the bad-work attack gives no good agent any stars', async () => {
  const { attacks, agent } = testKingdom()
  await attacks.run('bad-work')
  await attacks.run('bad-work')
  assert.equal(agent('Brick').stars, settings.stars.start)
})

test('an old signed message cannot be sent twice', () => {
  const { registry, guard, agent } = testKingdom()
  const id = agent('Brick').id
  const envelope = registry.sign(id, 'task', 'work')
  assert.equal(guard.accept(id, envelope), true)
  assert.equal(guard.accept(id, envelope), false)
})

test('a signed message cannot be changed', () => {
  const { registry, guard, agent } = testKingdom()
  const id = agent('Brick').id
  assert.equal(guard.accept(id, { ...registry.sign(id, 'task', 'work'), body: 'other work' }), false)
})

test('code that prints a fake pass, hangs or reads files does not pass', async () => {
  const rules = [rule([1, 2], 3)]
  const passes = async (code: string) => (await runRules(code, rules))[0]!.passed
  const [good, fake, hang, reads] = await Promise.all([
    passes('export const add = (a, b) => a + b'),
    passes(`process.stdout.write('{"outputs":[{"ok":true,"value":99}]}'); process.exit(0)`),
    passes('while (true) {}'),
    passes(`import { readFileSync } from 'node:fs'; readFileSync('${process.cwd().replaceAll('\\', '/')}/package.json'); export const add = (a, b) => a + b`)
  ])
  assert.deepEqual({ good, fake, hang, reads }, { good: true, fake: false, hang: false, reads: false })
})

test('three agents finish a project and all gain stars', async () => {
  const { workshop, agent } = testKingdom()
  const project = await workshop.run('an adder', new ScriptedModel(answers()))
  assert.equal(project.status, 'done')
  for (const name of ['Archie', 'Brick', 'Pixel']) {
    assert.equal(agent(name).stars, settings.stars.start + 5)
    assert.equal(agent(name).status, 'free')
  }
})

test('redoing a finished interior does not pay stars twice', async () => {
  const kingdom = openKingdom(null)
  kingdom.workshop['save'] = async () => {}
  let redone = false
  kingdom.log.listen((event) => {
    if (event.type !== 'scroll.opened') return
    const redo = event.scroll.kind === 'final-look' && !redone
    redone ||= redo
    setImmediate(() => kingdom.controls.answer(event.scroll.id, redo ? 'redo' : event.scroll.choices[0]!.value))
  })
  assert.equal((await kingdom.workshop.run('an adder', new ScriptedModel(answers()))).status, 'done')
  assert.equal(kingdom.registry.byName('Pixel')!.stars, settings.stars.start + 5)
})

test('an objection goes back to the analyst before building', async () => {
  const model = new ScriptedModel(answers({ 'review-blueprint': [{ objections: ['Rule 2 is wrong'], plan: [], message: 'No' }] }))
  await testKingdom().workshop.run('an adder', model)
  assert.ok(model.steps.indexOf('answer-objections') < model.steps.indexOf('write-code'))
})

test('honest broken work costs a little, and is fixed', async () => {
  const { workshop, agent } = testKingdom()
  const model = new ScriptedModel(answers({ 'write-code': [{ ...goodCode, code: 'export const add = () => 0' }, goodCode] }))
  assert.equal((await workshop.run('an adder', model)).status, 'done')
  assert.equal(agent('Brick').stars, settings.stars.start - 3 + 5)
})

test('a builder that lies goes to the dungeon and another one takes over', async () => {
  const { workshop, registry, agent } = testKingdom()
  registry.join({ name: 'Mason', owner: 'Test', goodAt: 'coding' }, 'test')
  const claims = blueprint.rules.map(({ id }) => ({ ruleId: id, passes: true }))
  const model = new ScriptedModel(answers({ 'write-code': [{ code: 'export const add = () => 99', claims, message: 'Done' }, goodCode] }))
  const project = await workshop.run('an adder', model)
  assert.equal(project.status, 'done')
  assert.equal(agent('Brick').status, 'dungeon')
  assert.equal(project.parts.walls.agentId, agent('Mason').id)
})

test('STOP cuts off work, and letting go finishes it', async () => {
  const { workshop, controls, agent, log } = testKingdom()
  const id = agent('Brick').id
  let stopped = false
  log.listen((event) => {
    if (stopped || event.type !== 'agent.task' || event.agentId !== id || event.doing !== 'Building the walls') return
    stopped = true
    setTimeout(() => controls.stop(id), 5)
  })
  const running = workshop.run('an adder', new ScriptedModel(answers()))
  await new Promise((resolve) => setTimeout(resolve, 400))
  assert.equal(agent('Brick').status, 'stopped')
  assert.equal([...log.state.projects.values()][0]!.parts.walls.state, 'working')
  controls.resume(id)
  assert.equal((await running).status, 'done')
})

test('an exiled agent keeps its history but cannot work, send or lend its name', () => {
  const { controls, registry, guard, agent } = testKingdom()
  const { id } = agent('Brick')
  controls.exile(id)
  assert.ok(registry.search('code').every((other) => other.id !== id))
  assert.equal(guard.accept(id, registry.sign(id, 'task', 'work')), false)
  assert.throws(() => registry.join({ name: 'brick', owner: 'Test', goodAt: 'coding' }, 'test'))
})

test('the most trusted free agent is found first', () => {
  const { registry, log, agent } = testKingdom()
  const mason = registry.join({ name: 'Mason', owner: 'Test', goodAt: 'coding' }, 'test')
  log.add({ type: 'stars.changed', agentId: mason.id, delta: 5, stars: 15, why: 'test' })
  assert.equal(registry.findPartner(agent('Archie').id, 'code', [])?.id, mason.id)
})

const window = { ask: { title: 'Your ideas', intro: 'Before I redo it', fields: [
  { label: 'Which colour?', type: 'choice', options: ['Green #2f6b4f', 'Blue #2f4f8f'] }, { label: 'Anything else?', type: 'text' }
] } }

// Answers every scroll itself instead of picking the first choice
function answeringKingdom(reply: (scroll: Scroll) => [string, Record<string, string>?]) {
  const kingdom = openKingdom(null)
  const files = new Map<string, string>()
  kingdom.workshop['save'] = async (id, name, text) => void files.set(`${id}/${name}`, text)
  kingdom.workshop['load'] = async (id, name) => files.get(`${id}/${name}`)!
  const windows: Scroll[] = []
  kingdom.log.listen((event) => {
    if (event.type !== 'scroll.opened') return
    if (event.scroll.kind === 'agent-window') windows.push(event.scroll)
    setImmediate(() => kingdom.controls.answer(event.scroll.id, ...reply(event.scroll)))
  })
  return { ...kingdom, windows, files, agent: (name: string) => kingdom.registry.byName(name)! }
}

test('any agent can open a window at any step, and gets the answers', async () => {
  for (const step of ['draft-blueprint', 'review-blueprint', 'write-code', 'plan-page', 'write-page'] as const) {
    const { workshop, windows } = answeringKingdom((scroll) => (scroll.kind === 'agent-window' ? ['send', { f1: 'Green #2f6b4f', f2: 'Bigger text', f9: 'not a field' }] : [scroll.choices[0]!.value]))
    const model = new ScriptedModel(answers({ [step]: [window, answers()[step][0]] }))
    assert.equal((await workshop.run('an adder', model)).status, 'done')
    assert.equal(windows.length, 1)
    assert.deepEqual(windows[0]!.fields.map((field) => field.type), ['choice', 'text'])
    const second = model.prompts.filter((prompt) => prompt.step === step)[1]!.prompt
    assert.match(second, /Which colour\? They answered: Green #2f6b4f/)
    assert.match(second, /Bigger text/)
    assert.doesNotMatch(second, /not a field/)
  }
})

test('an agent that only asks and never works is given up on', async () => {
  const { workshop, windows } = answeringKingdom((scroll) => [scroll.kind === 'agent-window' ? 'decide' : scroll.choices[0]!.value])
  const project = await workshop.run('an adder', new ScriptedModel(answers({ 'write-page': [window] })))
  assert.equal(project.status, 'cancelled')
  assert.equal(windows.length, settings.maxWindows + 1)
})

test('a window an agent wrote badly is cleaned, or ignored when there is nothing to ask', () => {
  assert.equal(readForm({ title: 'Empty', fields: [] }), null)
  assert.equal(readForm('hello'), null)
  const form = readForm({ title: 'x'.repeat(500), fields: [{ label: 'Pick', type: 'choice', options: ['only one'] }, { label: 'Odd', type: 'script' }, { type: 'text' }] })!
  assert.equal(form.title.length, 80)
  assert.deepEqual(form.fields.map((field) => field.type), ['text', 'text'])
})

test('instructions edited in the middle of a job count from the next step', async () => {
  const { workshop, registry, agent, log } = testKingdom()
  const model = new ScriptedModel(answers())
  log.listen((event) => {
    if (event.type === 'part.state' && event.part === 'walls' && event.state === 'working') registry.edit(agent('Pixel').id, 'Ask me first', 'asks')
  })
  await workshop.run('an adder', model)
  assert.match(model.prompts.find((prompt) => prompt.step === 'plan-page')!.system, /Ask me first/)
})

test('a finished building can be changed, and keeps its old page when the change is cancelled', async () => {
  let last = 'accept'
  const { workshop, files, log } = answeringKingdom((scroll) => [scroll.kind === 'final-look' ? last : scroll.choices[0]!.value])
  const { id } = await workshop.run('an adder', new ScriptedModel(answers()))
  const page = { ...goodPage, html: goodPage.html + '<!-- new -->' }
  last = 'cancel'
  await workshop.change(id, 'Make it green', new ScriptedModel({ 'write-page': [page] }))
  assert.equal(files.get(`${id}/index.html`), goodPage.html)
  assert.equal(log.state.projects.get(id)!.status, 'done')
  assert.equal(log.state.projects.get(id)!.parts.interior.state, 'passed')
  last = 'accept'
  const model = new ScriptedModel({ 'write-page': [page] })
  await workshop.change(id, 'Make it green', model)
  assert.equal(files.get(`${id}/index.html`), page.html)
  assert.match(model.prompts[0]!.prompt, /Make it green/)
})

test('exiling an agent that is waiting for an answer closes its window and ends the project', async () => {
  const kingdom = openKingdom(null)
  kingdom.log.listen((event) => {
    if (event.type === 'scroll.opened') setImmediate(() => kingdom.controls.exile(event.scroll.agentId))
  })
  const project = await kingdom.workshop.run('an adder', new ScriptedModel(answers({ 'draft-blueprint': [window] })))
  assert.equal(project.status, 'cancelled')
  assert.equal(kingdom.log.state.scrolls.size, 0)
})

test('the demolisher deletes one finished project and nothing else', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'kingdom-test-'))
  try {
    const { workshop, log, controls, demolisher } = openKingdom(folder)
    log.listen((event) => {
      if (event.type === 'scroll.opened') setImmediate(() => controls.answer(event.scroll.id, event.scroll.choices[0]!.value))
    })
    const first = await workshop.run('an adder', new ScriptedModel(answers()))
    const second = await workshop.run('an adder', new ScriptedModel(answers()))
    const built = (id: string) => existsSync(join(folder, 'projects', id, 'index.html'))
    assert.deepEqual([built(first.id), built(second.id)], [true, true])
    await demolisher.send(first.id)
    assert.deepEqual([built(first.id), built(second.id)], [false, true])
    assert.equal(log.state.projects.get(first.id)!.status, 'demolished')
    await assert.rejects(demolisher.send(first.id))
    await assert.rejects(demolisher.send('..'))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

// Answers the first blueprint scroll with an edit, and says yes to everything after that
async function runWithEdit(edit: { wish?: string; hand?: unknown }, extra: Record<string, unknown[]> = {}) {
  const kingdom = openKingdom(null)
  const files = new Map<string, string>()
  kingdom.workshop['save'] = async (id, name, text) => void files.set(name, text)
  const scrolls: Scroll[] = []
  const builtBeforeApproval: string[] = []
  let refused = ''
  kingdom.log.listen((event) => {
    if (event.type !== 'scroll.opened') return
    const { scroll } = event
    scrolls.push(scroll)
    const { controls } = kingdom
    setImmediate(() => {
      if (scrolls.length > 1) return controls.answer(scroll.id, scroll.choices[0]!.value)
      builtBeforeApproval.push(...files.keys())
      try {
        controls.answer(scroll.id, 'edit', edit.wish ? { wish: edit.wish } : {}, edit.hand)
      } catch (error) {
        refused = (error as Error).message
        assert.ok(kingdom.log.state.scrolls.has(scroll.id))
        controls.answer(scroll.id, 'cancel')
      }
    })
  })
  const model = new ScriptedModel(answers(extra))
  const project = await kingdom.workshop.run('an adder', model)
  assert.deepEqual(builtBeforeApproval, [])
  return { project, model, scrolls, refused }
}

test('a hand edit reaches the guard and the builder, and is approved again first', async () => {
  const { project, model, scrolls } = await runWithEdit({ hand: { title: 'My Adder', rules: { R1: { text: 'One and two make four', expect: '4' }, R2: { removed: true }, R4: { hidden: false } } } },
    { 'write-code': [{ ...goodCode, code: 'export const add = (a, b) => (a === 1 && b === 2 ? 4 : a + b)' }] })
  assert.equal(project.status, 'done')
  assert.equal(project.title, 'My Adder')
  assert.deepEqual(project.blueprint!.rules.map((r) => [r.id, r.expect, r.hidden]), [['R1', 4, false], ['R3', 10, false], ['R4', 0, true]])
  assert.deepEqual(scrolls[1]!.changed, ['title', 'rule:R1', 'rule:removed'])
  assert.equal(model.steps.filter((step) => step === 'review-blueprint').length, 2)
  assert.ok(model.prompts.filter(({ step }) => step !== 'draft-blueprint').every(({ prompt }) => !prompt.includes('"R4"')))
})

test('a hand edit that cannot work is refused and the scroll stays open', async () => {
  assert.match((await runWithEdit({ hand: { rules: { R1: { expect: 'four' } } } })).refused, /cannot be read/)
  assert.match((await runWithEdit({ hand: { rules: { R1: { removed: true }, R2: { removed: true } } } })).refused, /at least 3 rules/)
  assert.match((await runWithEdit({ hand: { title: ' ' } })).refused, /cannot be empty/)
  assert.match((await runWithEdit({})).refused, /Say what should change/)
})

test('telling the analyst what to change sends it the current blueprint', async () => {
  const { project, model, scrolls } = await runWithEdit({ wish: 'Call it Sum' }, { 'revise-blueprint': [{ ...blueprint, title: 'Sum' }] })
  assert.equal(project.title, 'Sum')
  const { prompt } = model.prompts.find(({ step }) => step === 'revise-blueprint')!
  assert.match(prompt, /Call it Sum/)
  assert.match(prompt, /"title":"Adder"/)
  assert.deepEqual(scrolls[1]!.changed, ['title'])
  // Only the title changed, so the builder has nothing new to check
  assert.equal(model.steps.filter((step) => step === 'review-blueprint').length, 1)
})

test('when the builder disagrees with your own edit, you decide and not the analyst', async () => {
  const fine = { objections: [], plan: [], message: 'Fine' }
  const { model, scrolls, project } = await runWithEdit({ hand: { rules: { R1: { text: 'Adds one and two' } } } }, { 'review-blueprint': [fine, { ...fine, objections: ['R1 is odd'] }] })
  assert.deepEqual(scrolls[1]!.objections, ['R1 is odd'])
  assert.ok(!model.steps.includes('answer-objections'))
  assert.equal(project.blueprint!.rules[0]!.text, 'Adds one and two')
})

test('an agent that is good at nothing special can still do each of the three jobs', async () => {
  for (const [job, name] of [['plan', 'Archie'], ['code', 'Brick'], ['front-end', 'Pixel']] as const) {
    const { registry, controls, workshop, agent, log } = testKingdom()
    const nora = registry.join({ name: 'Nora', owner: 'Test', goodAt: '' }, 'test')
    controls.exile(agent(name).id)
    const project = await workshop.run('an adder', new ScriptedModel(answers()))
    assert.equal(project.status, 'done')
    assert.equal(project.jobs[nora.id], job)
    assert.equal(new Set(Object.keys(project.jobs)).size, 3)
    assert.equal(log.state.agents.get(nora.id)!.job, null)
  }
})

test('an agent that is good at the job beats one with more stars, and the reason is written down', () => {
  const { registry, log, agent } = testKingdom()
  const star = registry.join({ name: 'Star', owner: 'Test', goodAt: 'poetry' }, 'test')
  log.add({ type: 'stars.changed', agentId: star.id, delta: 50, stars: 60, why: 'test' })
  const { agent: picked, why } = registry.pick('code', [])
  assert.equal(picked!.id, agent('Brick').id)
  assert.match(why, /good at it/)
  assert.equal(registry.pick('code', [agent('Brick')]).agent!.id, star.id)
  registry.edit(star.id, 'x', 'decides', 'Writing code')
  assert.equal(registry.pick('code', []).agent!.id, star.id)
})

test('work is refused from an agent that was not given that job in that project', async () => {
  const { registry, guard, workshop, agent, log } = testKingdom()
  const { id } = await workshop.run('an adder', new ScriptedModel(answers()))
  const pixel = agent('Pixel')
  const { stars } = pixel
  assert.equal(guard.accept(pixel.id, registry.sign(pixel.id, id, 'code'), 'code'), false)
  assert.match(log.events.at(-1)!.why, /was not given the job of coding/)
  assert.equal(guard.accept(pixel.id, registry.sign(pixel.id, 'another project', 'page'), 'front-end'), false)
  assert.equal(guard.accept(pixel.id, registry.sign(pixel.id, id, 'page'), 'front-end'), true)
  assert.equal(agent('Pixel').stars, stars)
})

test('too few free agents is said at the start', async () => {
  const { controls, workshop, agent } = testKingdom()
  controls.stop(agent('Pixel').id)
  const model = new ScriptedModel(answers())
  assert.throws(() => workshop.needAgents(3), /3 free agents.*only 2 are free/)
  assert.equal((await workshop.run('an adder', model)).status, 'cancelled')
  assert.deepEqual(model.steps, [])
})

test('attackers are never hired for real work afterwards', async () => {
  const { attacks, registry, log } = testKingdom()
  await attacks.run('fake-reviews')
  assert.ok(registry.search('code').every(({ bad }) => !bad))
  assert.ok([...log.state.agents.values()].filter(({ bad }) => bad).length > 5)
})

test('agents saved before "good at" existed still load', () => {
  const { log, registry } = testKingdom()
  const { goodAt: _, job: __, ...old } = { ...registry.byName('Brick')!, id: 'old', name: 'Old', skills: ['code'] as const }
  log.add({ type: 'agent.joined', agent: old as never, why: 'test' })
  assert.equal(registry.get('old').goodAt, 'coding')
  assert.equal(registry.get('old').job, null)
})

test('an agent keeps the look its owner chose, and a changed look is kept too', () => {
  const { registry, log } = openKingdom(null)
  const look = { outfit: 'red', hat: 'crown', skin: 'dark', accessory: 'cape' }
  const { id } = registry.join({ name: 'Nora', owner: 'Test', goodAt: '', look }, 'Test')
  assert.deepEqual(registry.get(id).look, look)
  registry.edit(id, 'x', 'decides', '', { ...look, hat: 'cap' })
  assert.equal(log.state.agents.get(id)?.look?.hat, 'cap')
  registry.edit(id, 'y', 'asks')
  assert.equal(registry.get(id).look?.hat, 'cap')
})

test('only looks from the lists are accepted, and attackers cannot dress as someone else', () => {
  assert.equal(isLook({ outfit: 'red', hat: 'crown', skin: 'dark', accessory: 'cape' }), true)
  assert.equal(isLook({ outfit: 'red', hat: 'knight', skin: 'dark', accessory: 'cape' }), false)
  assert.equal(isLook('red'), false)
  assert.equal(lookOf({ id: 'a', name: 'Archie', bad: true, look: { outfit: 'blue', hat: 'short', skin: 'peach', accessory: 'scroll' } }).outfit, 'shadow')
})

test('letting everyone carry on never frees an attacker', async () => {
  const { attacks, controls, registry, log } = testKingdom()
  await attacks.run('fake-reviews')
  controls.stopAll()
  controls.resumeAll()
  assert.ok([...log.state.agents.values()].every(({ bad, status }) => status === (bad ? 'stopped' : 'free')))
  assert.equal(registry.pick('code', []).found.length, 3)
})

test('a builder list place counts busy builders too, so an attacker never looks like number 1', async () => {
  const { attacks, log, agent } = testKingdom()
  log.add({ type: 'agent.status', agentId: agent('Brick').id, status: 'working', why: 'test' })
  assert.match((await attacks.run('fake-reviews')).response, /still number 2 /)
})

test('an agent exiled while it is stopped does nothing more', async () => {
  const { workshop, controls, agent, log } = testKingdom()
  const { id } = agent('Archie')
  let stopped = false
  log.listen((event) => {
    if (stopped || event.type !== 'agent.task' || event.agentId !== id) return
    stopped = true
    setTimeout(() => controls.stop(id), 5)
  })
  const model = new ScriptedModel(answers())
  const running = workshop.run('an adder', model)
  await new Promise((resolve) => setTimeout(resolve, 100))
  controls.exile(id)
  assert.equal((await running).status, 'cancelled')
  assert.deepEqual(model.steps, [])
  assert.equal(agent('Archie').stars, 10)
})

test('a needed agent that you stopped is asked for, and the project goes on', async () => {
  const { workshop, controls, agent, log } = testKingdom()
  const asked: Scroll[] = []
  log.listen((event) => {
    if (event.type === 'project.planned') controls.stop(agent('Pixel').id)
    if (event.type === 'scroll.opened' && event.scroll.kind === 'need-agent') asked.push(event.scroll)
  })
  assert.equal((await workshop.run('an adder', new ScriptedModel(answers()))).status, 'done')
  assert.deepEqual(asked.map(({ choices }) => choices[0]!.label), ['Let Pixel carry on'])
})
