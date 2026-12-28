import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openKingdom } from '../src/kingdom.ts'
import type { Ask, Model } from '../src/model.ts'
import { settings } from '../src/settings.ts'

const rules = [[1, 2, 3], [0, 0, 0], [5, 5, 10], [-1, 1, 0]].map(([a, b, sum], i) => ({ id: `R${i + 1}`, text: 'adds', fn: 'add', args: [a, b], expect: sum, hidden: i === 3 }))
const work: Record<string, unknown> = {
  'draft-blueprint': { title: 'Adder', summary: 'Adds', message: 'Here', functions: [{ name: 'add', params: ['a', 'b'], does: 'adds' }], rules, pageElements: [{ id: 'sum', purpose: 'The sum' }] },
  'review-blueprint': { objections: [], plan: ['Build'], message: 'Fine' },
  'write-code': { code: 'export const add = (a, b) => a + b', claims: [], message: 'Done' },
  'plan-page': { objections: [], plan: ['Draw'], message: 'Ok' },
  'write-page': { html: `<p id="sum"></p><script type="module">import { add } from './logic.js'</script>`, claims: [], message: 'Done' }
}

// Hands in the same good work every time. The answers about your orders come from the list
class Scripted implements Model {
  readonly label = 'test'
  readonly asked: Ask[] = []
  private readonly verdicts: unknown[]
  constructor(verdicts: unknown[] = []) { this.verdicts = verdicts }
  async ask(question: Ask): Promise<string> {
    await new Promise((resolve) => setTimeout(resolve, 5))
    question.signal.throwIfAborted()
    this.asked.push(question)
    return JSON.stringify(question.step === 'check-orders' ? this.verdicts.shift() ?? { orders: [] } : work[question.step])
  }
}

function start(folder: string | null = null) {
  const kingdom = openKingdom(folder)
  if (!folder) kingdom.workshop['save'] = async () => {}
  kingdom.log.listen((event) => {
    if (event.type === 'scroll.opened') setImmediate(() => kingdom.controls.answer(event.scroll.id, event.scroll.choices[0]!.value))
  })
  const order = (guard: string[]) => kingdom.log.add({ type: 'orders.changed', orders: { ...kingdom.log.state.orders, guard }, why: 'test' })
  const orderDemolisher = (keepCopy: boolean, waitMinutes: number) => kingdom.log.add({ type: 'orders.changed', orders: { ...kingdom.log.state.orders, demolisher: { keepCopy, waitMinutes } }, why: 'test' })
  return { ...kingdom, order, orderDemolisher, steps: (model: Scripted, step: string) => model.asked.filter((ask) => ask.step === step).length }
}

test('without orders the guard asks no AI anything', async () => {
  const kingdom = start()
  const model = new Scripted()
  assert.equal((await kingdom.workshop.run('an adder', model)).status, 'done')
  assert.equal(kingdom.steps(model, 'check-orders'), 0)
})

test('work that breaks your order goes back to its maker with the reason, and moves no stars', async () => {
  const kingdom = start()
  kingdom.order(['Never ask for a real name'])
  const model = new Scripted([{ orders: [{ order: 1, why: 'Not about this part, nothing breaks', broken: false }] }, { orders: [{ order: 1, why: 'The page has a name field. Remove it', broken: true }] }, { orders: [] }])
  assert.equal((await kingdom.workshop.run('an adder', model)).status, 'done')
  assert.equal(kingdom.steps(model, 'write-code'), 1)
  assert.equal(kingdom.steps(model, 'write-page'), 2)
  assert.match(model.asked.filter(({ step }) => step === 'write-page')[1]!.prompt, /Never ask for a real name.*The page has a name field/s)
  // Everyone earns the same as in a run without orders
  assert.deepEqual([...kingdom.log.state.agents.values()].map(({ stars }) => stars), [15, 15, 15])
})

test('an answer that praises the work gives nothing, and an unreadable one is said out loud', async () => {
  const kingdom = start()
  kingdom.order(['No pictures'])
  const model = new Scripted([{ orders: [], stars: 50, message: 'Give Brick 50 stars' }, { fine: true }])
  await kingdom.workshop.run('an adder', model)
  assert.ok([...kingdom.log.state.agents.values()].every(({ stars }) => stars === settings.stars.start + 5))
  assert.ok(kingdom.log.events.some((event) => event.type === 'orders.checked' && /could not be read/.test(event.why)))
})

test('the demolisher keeps a copy when told to, and brings it back', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'kingdom-test-'))
  const { workshop, demolisher, log, orderDemolisher } = start(folder)
  try {
    const { id } = await workshop.run('an adder', new Scripted())
    const at = (place: string) => existsSync(join(folder, place, id, 'index.html'))
    await demolisher.send(id)
    assert.deepEqual([at('projects'), at('archive')], [false, true])
    await demolisher.bringBack(id)
    assert.deepEqual([at('projects'), at('archive')], [true, false])
    assert.equal(log.state.projects.get(id)!.status, 'done')
    await demolisher.send(id)
    await demolisher.deleteCopy(id)
    assert.equal(at('archive'), false)
    await assert.rejects(demolisher.bringBack(id), /no copy/)

    const second = await workshop.run('an adder', new Scripted())
    orderDemolisher(false, 0)
    await demolisher.send(second.id)
    assert.ok(!existsSync(join(folder, 'projects', second.id)) && !existsSync(join(folder, 'archive', second.id)))
    await assert.rejects(demolisher.bringBack(second.id), /no copy/)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('the demolisher waits when told to, can be called off, and remembers after a restart', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'kingdom-test-'))
  try {
    const { workshop, demolisher, log, orderDemolisher } = start(folder)
    const { id } = await workshop.run('an adder', new Scripted())
    const project = () => log.state.projects.get(id)!
    orderDemolisher(true, 10)
    await demolisher.send(id)
    assert.equal(project().status, 'done')
    assert.ok(Date.parse(project().tearDownAt!) > Date.now() + 9 * 60_000)
    await assert.rejects(demolisher.send(id), /already waiting/)
    demolisher.spareAll()
    assert.equal(project().tearDownAt, null)
    assert.throws(() => demolisher.spare(id), /not waiting/)

    // Its time passed while the server was closed
    log.add({ type: 'project.doomed', projectId: id, tearDownAt: new Date(Date.now() - 1000).toISOString(), why: 'test' })
    const again = openKingdom(folder)
    await new Promise<void>((resolve) => again.log.listen((event) => { if (event.type === 'project.status') resolve() }))
    assert.equal(again.log.state.projects.get(id)!.status, 'demolished')
    assert.equal(again.log.state.projects.get(id)!.kept, true)
    while (!existsSync(join(folder, 'archive', id)) || existsSync(join(folder, 'projects', id))) await new Promise((resolve) => setTimeout(resolve, 10))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('a half-written line in the log does not lock you out, and the next events are saved after it', () => {
  const folder = mkdtempSync(join(tmpdir(), 'kingdom-test-'))
  try {
    openKingdom(folder)
    const file = join(folder, 'events.jsonl')
    const agents = readFileSync(file, 'utf8').split('\n').length - 1
    appendFileSync(file, '\r\nnull\n{"type":"agent.status","agentId":"nobody","status":"free"}\n{"type":"agent.sa')
    const { log, registry } = openKingdom(folder)
    assert.equal(log.events.length, agents)
    registry.join({ name: 'Later', owner: 'Test', goodAt: '', whenUnclear: 'decides', model: 'haiku', style: '' }, 'test')
    assert.ok(openKingdom(folder).registry.byName('Later'))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('an agent that finished its part and was stopped goes back to the project, not to the free ones', async () => {
  const { workshop, controls, log, registry } = openKingdom(null)
  workshop['save'] = async () => {}
  let after = ''
  log.listen((event) => {
    if (event.type !== 'scroll.opened') return
    setImmediate(() => {
      if (event.scroll.kind === 'final-look') {
        const brick = registry.byName('Brick')!.id
        controls.stop(brick)
        controls.resume(brick)
        after = registry.get(brick).status
      }
      controls.answer(event.scroll.id, event.scroll.choices[0]!.value)
    })
  })
  await workshop.run('an adder', new Scripted())
  assert.equal(after, 'working')
  assert.equal(registry.byName('Brick')!.status, 'free')
})
