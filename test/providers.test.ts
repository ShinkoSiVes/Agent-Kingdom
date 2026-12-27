import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { effortFor } from '../src/model.ts'
import { Connection } from '../src/providers.ts'

const key = 'made-up-key-for-tests'
const question = { step: 'write-code', system: 'Be brief', prompt: 'Hi', signal: new AbortController().signal }

type Sent = { url: string; body: any; auth: string | null }

// Stands in for the internet: no test calls a real provider
function fakeInternet(t: TestContext, reply: (sent: Sent) => [number, unknown]): Sent[] {
  const sent: Sent[] = []
  t.mock.method(globalThis, 'fetch', async (url: any, init: any) => {
    const headers = new Headers(init?.headers)
    const one = { url: String(url?.url ?? url), body: init?.body ? JSON.parse(init.body) : null, auth: headers.get('authorization') ?? headers.get('x-api-key') }
    sent.push(one)
    const [status, body] = reply(one)
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  })
  return sent
}

const models = { data: [{ id: 'gpt-test' }, { id: 'gpt-test-audio' }, { id: 'text-embedding-test' }] }
const answer = { choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 40, completion_tokens: 6 } }

test('a wrong key is refused, and never shows up in the error', async (t) => {
  fakeInternet(t, () => [401, { type: 'error', error: { type: 'authentication_error', message: `Incorrect API key provided: ${key}` } }])
  for (const provider of ['openai', 'gemini', 'openrouter', 'claude']) {
    const connection = new Connection()
    await assert.rejects(connection.connect(provider, key), (error: Error) => /did not accept this key/.test(error.message) && !error.message.includes(key))
    assert.equal(connection.view().provider, '')
  }
})

test('the page never gets the key back', async (t) => {
  fakeInternet(t, () => [200, models])
  const connection = new Connection()
  await connection.connect('openai', key)
  assert.ok(!JSON.stringify(connection.view()).includes(key))
})

test('only models that can chat are offered, and one must be picked', async (t) => {
  fakeInternet(t, () => [200, models])
  const connection = new Connection()
  await connection.connect('openai', key)
  assert.deepEqual(connection.view().models, ['gpt-test'])
  assert.throws(() => connection.open(), /Pick a model/)
  assert.throws(() => connection.choose('something-else'), /from the list/)
})

test('answers come from the chosen account and the tokens are counted', async (t) => {
  const sent = fakeInternet(t, ({ body }) => [200, body ? answer : models])
  const connection = new Connection()
  await connection.connect('openai', key)
  connection.choose('gpt-test')
  assert.equal(await connection.open().ask(question), '{"ok":true}')
  assert.deepEqual(connection.view().used, { input: 40, output: 6, calls: 1 })
  assert.ok(sent.every(({ url, auth }) => url.startsWith('https://api.openai.com/v1/') && auth === `Bearer ${key}`))
})

test('a model without an effort setting still works', async (t) => {
  const sent = fakeInternet(t, ({ body }) => (!body ? [200, models] : body.reasoning_effort ? [400, { error: { message: 'Unsupported: reasoning_effort' } }] : [200, answer]))
  const connection = new Connection()
  await connection.connect('openai', key)
  connection.choose('gpt-test')
  assert.equal(await connection.open().ask(question), '{"ok":true}')
  assert.equal(sent.filter(({ body }) => body).length, 2)
})

test('forgetting the key stops the agents from using it', async (t) => {
  fakeInternet(t, () => [200, models])
  const connection = new Connection()
  await connection.connect('openai', key)
  connection.forget()
  assert.throws(() => connection.open(), /Connect an AI first/)
})

test('text that cannot be a key is refused before anything is sent', async (t) => {
  const sent = fakeInternet(t, () => [200, models])
  await assert.rejects(new Connection().connect('openai', 'two words\nhere'), /does not look like/)
  await assert.rejects(new Connection().connect('toString', key), /Pick which AI/)
  assert.equal(sent.length, 0)
})

test('only planning gets the longer thinking', () => {
  assert.equal(effortFor('draft-blueprint'), 'medium')
  assert.equal(effortFor('answer-objections'), 'medium')
  assert.equal(effortFor('revise-blueprint'), 'medium')
  for (const step of ['review-blueprint', 'write-code', 'plan-page', 'write-page']) assert.equal(effortFor(step), 'low')
})
