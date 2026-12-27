import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkBlueprint } from '../src/blueprint.ts'
import { apiFile } from '../src/host.ts'
import { openKingdom } from '../src/kingdom.ts'
import { appFiles, tryApp } from '../src/pack.ts'
import type { Job } from '../src/types.ts'
import { zip } from '../src/zip.ts'

const dockerfile = `FROM node:24-alpine
WORKDIR /app
COPY . .
RUN mkdir -p /data && chown node /data
ENV DATA_DIR=/data
USER node
EXPOSE 3000
CMD ["node", "server.mjs"]`
const guide = 'Run npm start. Set PORT to change the port. Keep DATA_DIR.'
const logic = 'export const double = (n) => n * 2'
const serverCode = `export const add = (data, { name } = {}) => name
  ? { data: { names: [...data.names, name] }, reply: { ok: true } }
  : { data, reply: { error: 'Give a name' } }`
const page = `<p id="out"></p><script type="module">import { double } from './logic.js'; import { call } from './api.js'</script>`
const blueprint = {
  title: 'Guest list!', summary: 'Saves names', message: 'Here',
  functions: [{ name: 'double', params: ['n'], does: 'doubles' }],
  rules: [1, 2, 3].map((n) => ({ id: `R${n}`, text: `doubles ${n}`, fn: 'double', args: [n], expect: n * 2, hidden: false })),
  pageElements: [{ id: 'out', purpose: 'The result' }],
  server: {
    start: { names: [] }, actions: [{ name: 'add', input: '{ name }', does: 'adds a name' }],
    rules: ['Ana', 'Ben'].map((name) => ({ id: name, text: `adds ${name}`, fn: 'add', args: [{ names: [] }, { name }], expect: { data: { names: [name] }, reply: { ok: true } }, hidden: false }))
  }
}
const answers: Record<string, unknown> = {
  'draft-blueprint': blueprint,
  'review-blueprint': { objections: [], plan: [], message: 'Fine' },
  'write-code': { code: logic, claims: [], message: 'Done' },
  'write-server': { code: serverCode, claims: [], message: 'Done' },
  'plan-page': { objections: [], plan: [], message: 'Ok' },
  'write-page': { html: page, claims: [], message: 'Done' },
  'write-package': { dockerfile, guide, claims: [], message: 'Packed' }
}

// Builds a real project in a temporary folder, with the extra jobs it needs
async function inFolder(needs: Job[], use: (folder: string, project: Awaited<ReturnType<ReturnType<typeof openKingdom>['workshop']['run']>>) => Promise<void>) {
  const folder = await mkdtemp(join(tmpdir(), 'kingdom-test-'))
  try {
    const { log, registry, controls, workshop } = openKingdom(folder)
    log.listen((event) => {
      if (event.type === 'scroll.opened') setImmediate(() => controls.answer(event.scroll.id, event.scroll.choices[0]!.value))
    })
    for (const name of ['Rack', 'Anchor']) registry.join({ name, owner: 'Test', goodAt: name === 'Rack' ? 'Backend' : 'Deployment' }, 'Test')
    const project = await workshop.run('A guest list', { label: 'test', ask: async ({ step }) => JSON.stringify(answers[step]) }, needs)
    await use(join(folder, 'projects', project.id), project)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

test('five agents build an app with a server and pack it, and the packed app really runs', async () => {
  await inFolder(['backend', 'deploy'], async (folder, project) => {
    assert.equal(project.status, 'done')
    assert.equal(project.parts.package?.state, 'passed')
    assert.equal(new Set(Object.values(project.jobs)).size, 5)
    const files = await appFiles(folder, project.blueprint!)
    assert.equal(JSON.parse(files['package.json']!).name, 'guest-list')
    assert.equal(files['api.js'], apiFile)
    assert.equal(await readFile(join(folder, 'data.json'), 'utf8'), '{"names":[]}')

    const failing = async (change: Record<string, string>) =>
      (await tryApp({ ...files, ...change }, project.blueprint!)).filter(({ passed }) => !passed).map(({ ruleId }) => ruleId)
    const results = await Promise.all([
      failing({}),
      failing({ 'server-logic.js': 'export const add = () => { throw new Error("no") }' }),
      failing({ 'server-logic.js': 'this is not code' }),
      failing({ Dockerfile: dockerfile.replace('USER node', 'RUN curl example.com') }),
      failing({ Dockerfile: dockerfile.replace(/node:24-alpine/, 'stranger/image') }),
      failing({ 'README.md': 'Just run it' })
    ])
    assert.deepEqual(results, [[], ['server'], ['starts', 'page', 'server', 'private'], ['dockerfile'], ['dockerfile'], ['guide']])
  })
})

test('an app without a server can be packed too', async () => {
  answers['write-page'] = { html: page.replace("import { call } from './api.js'", ''), claims: [], message: 'Done' }
  await inFolder(['deploy'], async (folder, project) => {
    assert.equal(project.status, 'done')
    const files = await appFiles(folder, project.blueprint!)
    assert.equal('server-logic.js' in files, false)
    assert.equal(project.size, 'castle')
  })
})

test('a small server plan is never kept when nobody asked for a server', () => {
  assert.equal(checkBlueprint(blueprint).server, undefined)
})

test('the download is a zip with every file in it', () => {
  const file = zip({ 'a.txt': 'hello', 'b.txt': 'there' })
  assert.equal(file.subarray(0, 4).toString('latin1'), 'PK\x03\x04')
  assert.equal(file.readUInt16LE(file.length - 12), 2)
  assert.ok(file.includes('hello') && file.includes('there'))
})
