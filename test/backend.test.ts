import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkBlueprint, editBlueprint } from '../src/blueprint.ts'
import { AppHost } from '../src/host.ts'
import { openKingdom } from '../src/kingdom.ts'
import type { Ask } from '../src/model.ts'
import { runAction } from '../src/sandbox.ts'

const serverCode = `export const add = (data, { name } = {}) => typeof name === 'string' && name
  ? { data: { names: [...data.names, name] }, reply: { ok: true } }
  : { data, reply: { error: 'Give a name' } }
export const read = (data) => ({ data, reply: data.names })
export const crash = () => { throw new Error('broken') }
export const empty = () => 5`
const server = {
  start: { names: [] },
  actions: ['add', 'read', 'crash', 'empty'].map((name) => ({ name, input: '{ name }', does: name })),
  rules: [
    { id: 'S1', text: 'Adds a name', fn: 'add', args: [{ names: [] }, { name: 'Ana' }], expect: { data: { names: ['Ana'] }, reply: { ok: true } }, hidden: false },
    { id: 'S2', text: 'Secret: no name is an error', fn: 'add', args: [{ names: [] }, {}], expect: { data: { names: [] }, reply: { error: 'Give a name' } }, hidden: true }
  ]
}
const blueprint = {
  title: 'Guest list', summary: 'Saves names', message: 'Here',
  functions: [{ name: 'tidy', params: ['name'], does: 'trims' }],
  rules: ['a', 'b', 'c'].map((letter, i) => ({ id: `R${i}`, text: `trims ${letter}`, fn: 'tidy', args: [` ${letter} `], expect: letter, hidden: false })),
  pageElements: [{ id: 'names', purpose: 'The list' }],
  server
}
const page = (extra: string) => `<ul id="names"></ul><script type="module">import { tidy } from './logic.js'; ${extra}</script>`
const answers: Record<string, unknown> = {
  'draft-blueprint': blueprint,
  'review-blueprint': { objections: [], plan: [], message: 'Fine' },
  'write-code': { code: 'export const tidy = (name) => name.trim()', claims: [], message: 'Done' },
  'write-server': { code: serverCode, claims: [], message: 'Done' },
  'plan-page': { objections: [], plan: [], message: 'Ok' },
  'write-page': { html: page("import { call } from './api.js'"), claims: [], message: 'Done' }
}

// Runs one project with a server. Every scroll gets its first choice
async function build(helpers = 4) {
  const { log, registry, controls, workshop } = openKingdom(null)
  const saved = new Map<string, string>()
  workshop['save'] = async (_id: string, name: string, text: string) => void saved.set(name, text)
  log.listen((event) => {
    if (event.type === 'scroll.opened') setImmediate(() => controls.answer(event.scroll.id, event.scroll.choices[0]!.value))
  })
  if (helpers > 3) registry.join({ name: 'Rack', owner: 'Test', goodAt: 'Backend and saved data' }, 'Test')
  const asked: Ask[] = []
  const model = { label: 'test', ask: async (question: Ask) => (asked.push(question), JSON.stringify(answers[question.step])) }
  const project = await workshop.run('A guest list', model, ['backend'])
  return { project, registry, log, asked, saved }
}

test('a project with saved data gets its own agent, server and castle', async () => {
  const { project, registry, saved } = await build()
  assert.equal(project.status, 'done')
  assert.equal(project.size, 'castle')
  assert.equal(project.parts.server?.state, 'passed')
  assert.equal(project.parts.server?.agentId, registry.byName('Rack')!.id)
  assert.ok(saved.has('server-logic.js') && saved.has('api.js'))
  assert.equal(saved.get('data.json'), '{"names":[]}')
})

test('three agents are not enough for a project with a server', async () => {
  const { project, log } = await build(3)
  assert.equal(project.status, 'cancelled')
  assert.match(log.events.findLast((event) => event.type === 'project.status')!.why, /takes 4 free agents/)
})

test('hidden server rules are never shown to the other agents', async () => {
  const { asked } = await build()
  const seenBy = asked.filter(({ prompt }) => prompt.includes('Secret: no name')).map(({ step }) => step)
  assert.deepEqual(seenBy, [])
})

test('a page that never calls the server fails the check', () => {
  const { registry, guard } = openKingdom(null)
  const outcome = guard.checkPage('p', registry.byName('Pixel')!.id, checkBlueprint(blueprint, true), page(''), [])
  assert.deepEqual(outcome.results.filter(({ passed }) => !passed).map(({ ruleId }) => ruleId), ['uses-server'])
})

test('a server plan without testable rules is refused, and a small project never gets one', () => {
  assert.throws(() => checkBlueprint({ ...blueprint, server: undefined }, true), /The server needs/)
  assert.throws(() => checkBlueprint({ ...blueprint, server: { ...server, rules: [{ ...server.rules[0], expect: 5 }] } }, true), /The server needs/)
  assert.equal('server' in checkBlueprint(blueprint), false)
})

test('editing by hand keeps the server as it was', () => {
  const before = checkBlueprint(blueprint, true)
  const after = editBlueprint(before, { title: 'Party list', server: { start: {}, actions: [], rules: [] } })
  assert.equal(after.title, 'Party list')
  assert.deepEqual(after.server, before.server)
})

test('the app server saves data, one request at a time, and a crash changes nothing', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'kingdom-test-'))
  try {
    await writeFile(join(folder, 'server-logic.js'), serverCode)
    const host = new AppHost()
    await Promise.all(['Ana', 'Ben', 'Cy'].map((name) => host.call(folder, server, 'add', { name })))
    assert.deepEqual(await host.call(folder, server, 'read', {}), ['Ana', 'Ben', 'Cy'])
    await assert.rejects(host.call(folder, server, 'crash', {}), /broken/)
    await assert.rejects(host.call(folder, server, 'empty', {}), /without its data/)
    await assert.rejects(host.call(folder, server, 'constructor', {}), /no such action/)
    assert.equal(await readFile(join(folder, 'data.json'), 'utf8'), '{"names":["Ana","Ben","Cy"]}')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test('server code cannot read files on this computer', async () => {
  const code = `import { readFileSync } from 'node:fs'\nexport const peek = (data) => ({ data, reply: readFileSync(${JSON.stringify(import.meta.filename)}, 'utf8') })`
  await assert.rejects(runAction(code, 'peek', {}, {}), /server failed/)
})
