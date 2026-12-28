import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { effortFor, type Ask } from '../src/model.ts'
import { Connection } from '../src/providers.ts'

const key = 'made-up-key-for-tests'
const question: Ask = { step: 'write-code', model: 'sonnet', system: 'Be brief', prompt: 'Hi', signal: new AbortController().signal }

type Sent = { url: string; body: any; auth: string | null }

// Stands in for the internet: no test calls the real Claude
function fakeInternet(t: TestContext, reply: (sent: Sent) => [number, unknown]): Sent[] {
  const sent: Sent[] = []
  t.mock.method(globalThis, 'fetch', async (url: any, init: any) => {
    const headers = new Headers(init?.headers)
    const one = { url: String(url?.url ?? url), body: init?.body ? JSON.parse(init.body) : null, auth: headers.get('authorization') ?? headers.get('x-api-key') }
    sent.push(one)
    const [status, body] = reply(one)
    const streamed = typeof body === 'string'
    return new Response(streamed ? body : JSON.stringify(body), { status, headers: { 'content-type': streamed ? 'text/event-stream' : 'application/json' } })
  })
  return sent
}

const listOf = (...ids: string[]) => ({ data: ids.map((id) => ({ type: 'model', id })), has_more: false, first_id: ids[0], last_id: ids.at(-1) })
// Newest first, the way Claude lists them
const models = listOf('claude-opus-test-2', 'claude-sonnet-test-2', 'claude-haiku-test-2', 'claude-sonnet-test-1')

// The pieces Claude sends while it writes an answer
const answer = [
  { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'test', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 40, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '{"ok":true}' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 6 } },
  { type: 'message_stop' }
].map((piece) => `event: ${piece.type}\ndata: ${JSON.stringify(piece)}\n\n`).join('')

test('a wrong key is refused, and never shows up in the error', async (t) => {
  fakeInternet(t, () => [401, { type: 'error', error: { type: 'authentication_error', message: `Incorrect API key provided: ${key}` } }])
  const connection = new Connection()
  await assert.rejects(connection.connect('claude', key), (error: Error) => /did not accept this key/.test(error.message) && !error.message.includes(key))
  assert.equal(connection.view().provider, '')
})

test('the page never gets the key back', async (t) => {
  fakeInternet(t, () => [200, models])
  const connection = new Connection()
  await connection.connect('claude', key)
  assert.ok(!JSON.stringify(connection.view()).includes(key))
})

test('every question goes to the newest model of the kind the agent runs on', async (t) => {
  const sent = fakeInternet(t, ({ body }) => [200, body ? answer : models])
  const connection = new Connection()
  await connection.connect('claude', key)
  const model = connection.open()
  for (const kind of ['haiku', 'sonnet', 'opus'] as const) assert.equal(await model.ask({ ...question, model: kind }), '{"ok":true}')
  assert.deepEqual(sent.flatMap(({ body }) => body?.model ?? []), ['claude-haiku-test-2', 'claude-sonnet-test-2', 'claude-opus-test-2'])
  assert.deepEqual(connection.view().used, { input: 120, output: 18, calls: 3 })
  assert.ok(sent.every((one) => one.url.startsWith('https://api.anthropic.com/v1/') && one.auth?.endsWith(key)))
})

test('an account without one of the models is told so before any work starts', async (t) => {
  fakeInternet(t, () => [200, listOf('claude-sonnet-test-2', 'claude-haiku-test-2')])
  const connection = new Connection()
  await assert.rejects(connection.connect('claude', key), /cannot use Claude Opus/)
  assert.equal(connection.view().provider, '')
})

test('forgetting the key stops the agents from using it', async (t) => {
  fakeInternet(t, () => [200, models])
  const connection = new Connection()
  await connection.connect('claude', key)
  connection.forget()
  assert.throws(() => connection.open(), /Connect an AI first/)
})

test('text that cannot be a key is refused before anything is sent', async (t) => {
  const sent = fakeInternet(t, () => [200, models])
  await assert.rejects(new Connection().connect('claude', 'two words\nhere'), /does not look like/)
  await assert.rejects(new Connection().connect('toString', key), /Pick which AI/)
  assert.equal(sent.length, 0)
})

test('only planning gets the longer thinking', () => {
  assert.equal(effortFor('draft-blueprint'), 'medium')
  assert.equal(effortFor('answer-objections'), 'medium')
  assert.equal(effortFor('revise-blueprint'), 'medium')
  for (const step of ['review-blueprint', 'write-code', 'plan-page', 'write-page']) assert.equal(effortFor(step), 'low')
})
