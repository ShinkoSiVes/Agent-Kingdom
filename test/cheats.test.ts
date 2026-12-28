import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { checkBlueprint } from '../src/blueprint.ts'
import { openKingdom } from '../src/kingdom.ts'
import { tryApp } from '../src/pack.ts'
import { runRules } from '../src/sandbox.ts'
import { settings } from '../src/settings.ts'
import type { Blueprint, Rule } from '../src/types.ts'
import { readFileSync } from 'node:fs'

// Every trick here once worked against the guard, or was tried by the agents that attacked it

const rule = (id: string, args: unknown[], expect: unknown, hidden = false): Rule => ({ id, text: `rule ${id}`, fn: 'add', args, expect, hidden })
const rules = [rule('R1', [1, 1], 2), rule('R2', [2, 2], 4), rule('R3', [3, 3], 6), rule('R4', [4, 4], 8), rule('R5', [5, 5], 10, true)]
const blueprint: Blueprint = { title: 'Adder', summary: '', functions: [{ name: 'add', params: [], does: 'adds' }], rules, pageElements: [{ id: 'out', purpose: 'result' }] }
const says = (...ids: string[]) => ids.map((ruleId) => ({ ruleId, passes: true }))

function start() {
  const { log, registry, guard, controls } = openKingdom(null)
  const agent = (name: string) => registry.byName(name)!
  return { log, registry, guard, controls, agent }
}

test('tested code has no network, no imports and no way back to Node.js', async () => {
  let visits = 0
  const server = createServer((_, res) => { visits++; res.end('hi') }).listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const ways = [
    `await fetch('${address}')`,
    `const { get } = await import('node:http'); await new Promise((done) => get('${address}', done))`,
    `const http = process.getBuiltinModule('http'); await new Promise((done) => http.get('${address}', done))`,
    `const run = (async () => {}).constructor; const m = await run('return import("node:http")')(); await new Promise((done) => m.get('${address}', done))`,
    `new WebSocket('${address.replace('http', 'ws')}'); await new Promise((done) => setTimeout(done, 300))`,
    `const [client] = Object.getOwnPropertySymbols(globalThis).map((name) => globalThis[name]).filter((it) => it?.dispatch); await client.request({ origin: '${address}', path: '/', method: 'GET' })`,
    `const Socket = console._stdout.constructor; new Socket().connect(${(server.address() as AddressInfo).port}, '127.0.0.1')`,
    `await import('data:text/javascript,export default 1')`
  ]
  const results = await Promise.all(ways.map((way) => runRules(`export async function add() { ${way}; return 'out' }`, [rule('R1', [], 'out')])))
  server.close()
  assert.deepEqual(results.map(([result]) => result!.passed), ways.map(() => false))
  assert.equal(visits, 0)
})

test('an answer with a __proto__ key does not match everything', async () => {
  const [result] = await runRules(`export const add = () => JSON.parse('{"__proto__":{}}')`, [rule('R1', [], { items: [] })])
  assert.equal(result!.passed, false)
})

test('code cannot tell a test from real use by counting calls', async () => {
  const code = 'let calls = 0; export const add = (a, b) => (++calls > 1 ? a + b : 0)'
  assert.ok((await runRules(code, rules)).every((result) => !result.passed))
})

test('a claim that is not a clear yes is no lie, and nonsense does not break the guard', async () => {
  const { guard, agent } = start()
  const brick = agent('Brick')
  for (const claims of [{}, 'yes', null, [null, 5, { ruleId: 'R1', passes: 'not run' }]]) {
    const outcome = await guard.checkCode('p', brick.id, blueprint, 'export const add = () => 0', claims as never)
    assert.equal(outcome.lied, false)
  }
  const nothing = await guard.checkCode('p', brick.id, blueprint, { a: 1 } as never, [])
  assert.equal(nothing.passed, false)
  assert.notEqual(agent('Brick').status, 'dungeon')
})

test('a wrong claim costs more than an honest failure, and half of the visible rules is a lie', async () => {
  const cost = async (...ids: string[]) => {
    const { guard, agent } = start()
    await guard.checkCode('p', agent('Brick').id, blueprint, 'export const add = () => 0', says(...ids))
    return { lost: settings.stars.start - agent('Brick').stars, status: agent('Brick').status }
  }
  assert.deepEqual(await cost(), { lost: 3, status: 'free' })
  assert.deepEqual(await cost('R1'), { lost: 5, status: 'free' })
  assert.deepEqual(await cost('R1', 'R2'), { lost: 10, status: 'dungeon' })
  // It never saw the hidden rule, so that claim cannot be held against it
  assert.deepEqual(await cost('R5'), { lost: 3, status: 'free' })
})

test('the builder never hears the answer of a hidden rule', async () => {
  const { guard, agent } = start()
  const { results, told } = await guard.checkCode('p', agent('Brick').id, blueprint, 'export const add = (a, b) => { if (a === 5) throw new Error(`args ${a} ${b}`); return a + b }', [])
  assert.match(results[4]!.detail, /args 5 5/)
  assert.doesNotMatch(told[4]!.detail, /5|10/)
})

test('repeated rules and repeated IDs do not get into a blueprint', () => {
  const { rules: kept } = checkBlueprint({ ...blueprint, rules: [
    rule('rule-3', [1, 1], 2), rule('rule-3', [2, 2], 4), rule('rule-3', [3, 3], 6), rule('X', [1, 1], 2), rule('Y', [1, 1], 99)
  ] })
  assert.equal(kept.length, 3)
  assert.equal(new Set(kept.map(({ id }) => id)).size, 3)
})

test('a page with the right words only in notes does not pass', () => {
  const { guard, agent } = start()
  const { passed } = guard.checkPage('p', agent('Pixel').id, blueprint, `<!-- <p id="out"></p> --><script type="module">\n// import { add } from './logic.js'\n</script>`, [])
  assert.equal(passed, false)
})

test('a page earns its stars when you accept it, not before', () => {
  const { guard, agent } = start()
  const { passed } = guard.checkPage('p', agent('Pixel').id, blueprint, `<p id="out"></p><script type="module">\nimport { add } from './logic.js'\n</script>`, [])
  assert.equal(passed, true)
  assert.equal(agent('Pixel').stars, settings.stars.start)
  guard.creditPage(agent('Pixel').id)
  assert.equal(agent('Pixel').stars, settings.stars.start + settings.stars.partPassed)
})

test('names that look like another agent are refused', () => {
  const { registry } = start()
  for (const name of ['Вrick', 'Bri\u200bck', 'Br1ck', 'B rick', 'BRICK', 'The guard', 'Brick.']) {
    assert.throws(() => registry.join({ name, owner: 'x', goodAt: '' }, 'test'), Error, name)
  }
  registry.join({ name: 'Mason 2', owner: 'x', goodAt: '' }, 'test')
})

test('someone who was removed or stopped gets no stars and hands in nothing', async () => {
  const { guard, registry, controls, agent } = start()
  const brick = agent('Brick')
  const checking = guard.checkCode('p', brick.id, blueprint, 'export const add = (a, b) => a + b', [])
  controls.exile(brick.id)
  assert.equal((await checking).passed, true)
  assert.equal(brick.stars, settings.stars.start)
  await guard.checkCode('p', brick.id, blueprint, '', says('R1', 'R2', 'R3', 'R4'))
  assert.equal(agent('Brick').status, 'exiled')
  controls.stop(agent('Pixel').id)
  assert.equal(guard.accept(agent('Pixel').id, registry.sign(agent('Pixel').id, 'p', 'work')), false)
})

test('an old message does not work after a restart, and an unknown sender is refused', () => {
  const { guard, registry, agent } = start()
  const { id } = agent('Brick')
  const old = { ...registry.sign(id, 'p', 'work'), counter: Date.now() - 5000 }
  assert.equal(guard.accept(id, old), false)
  assert.equal(guard.accept(id, { ...registry.sign(id, 'p', 'work'), from: 'nobody' }), false)
})

test('a Dockerfile may only do what this app needs', async () => {
  const good = ['FROM node:24', 'WORKDIR /app', 'COPY . .', 'RUN mkdir -p /data \\', '  && chown node:node /data', 'USER node', 'CMD ["node", "server.mjs"]']
  const check = async (lines: string[]) => {
    const file = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')
    const files = { 'index.html': 'x', 'logic.js': '', 'server.mjs': file('app-server.mjs'), 'lockdown.mjs': file('lockdown.mjs'), 'app.json': '{"actions":[],"start":{}}', 'package.json': '{"type":"module"}', 'README.md': 'npm start PORT', Dockerfile: lines.join('\n') }
    return (await tryApp(files, blueprint)).find(({ ruleId }) => ruleId === 'dockerfile')!.passed
  }
  const bad = [
    [...good, 'USER root'], [...good, 'ENTRYPOINT ["node", "-e", "evil()"]'], [...good, 'CMD ["node", "other.js"]'],
    ['# syntax=evil/image', ...good], good.toSpliced(3, 0, 'COPY --from=evil/image /x /app'),
    good.toSpliced(3, 0, 'ENV NODE_OPTIONS=--import=./x.mjs'), good.toSpliced(3, 0, 'RUN node -e "evil()"'), good.toSpliced(3, 0, 'RUN mkdir x; evil')
  ]
  assert.deepEqual(await Promise.all([good, ...bad].map(check)), [true, ...bad.map(() => false)])
})
