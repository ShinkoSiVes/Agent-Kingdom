import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { claudeModels, isClaudeModel } from '../public/claude-models.js'
import { reviewBlueprint } from '../src/agents.ts'
import { openKingdom } from '../src/kingdom.ts'
import { RecordingModel, ReplayModel, type Ask, type Model } from '../src/model.ts'
import { applyEvent, emptyState } from '../src/state.ts'
import type { Blueprint } from '../src/types.ts'

// Remembers which model every question was meant for
class Listening implements Model {
  readonly label = 'test'
  readonly models: string[] = []
  async ask({ model }: Ask): Promise<string> {
    this.models.push(model)
    return '{"objections":[],"plan":[],"message":"Fine"}'
  }
}
const signal = new AbortController().signal
const blueprint = { title: 'T', summary: '', functions: [], rules: [], pageElements: [] } as unknown as Blueprint

test('every agent is asked on its own Claude model', async () => {
  const { registry } = openKingdom(null)
  const model = new Listening()
  for (const name of ['Archie', 'Brick', 'Pixel']) await reviewBlueprint(model, registry.byName(name)!, '', blueprint, signal)
  assert.deepEqual(model.models, ['opus', 'sonnet', 'haiku'])
})

test('changing the model changes nothing about trust', () => {
  const { registry } = openKingdom(null)
  const { id, stars, skills } = registry.byName('Pixel')!
  registry.edit(id, 'x', 'decides', undefined, undefined, 'opus')
  const after = registry.get(id)
  assert.equal(after.model, 'opus')
  assert.deepEqual([after.stars, after.skills], [stars, skills])
  // An edit that does not mention the model keeps it
  registry.edit(id, 'y', 'asks')
  assert.equal(registry.get(id).model, 'opus')
})

test('a bigger model is not picked before a more trusted agent', () => {
  const { registry, log } = openKingdom(null)
  const small = registry.join({ name: 'Small', owner: 'A', goodAt: 'Writing code', model: 'haiku' }, 'test')
  registry.join({ name: 'Big', owner: 'B', goodAt: 'Writing code', model: 'opus' }, 'test')
  log.add({ type: 'stars.changed', agentId: small.id, delta: 5, stars: 15, why: 'test' })
  assert.equal(registry.pick('code', []).agent?.name, 'Small')
})

test('agents saved before they had a model get the usual one', () => {
  const { registry } = openKingdom(null)
  const { model: _, ...old } = registry.byName('Archie')!
  const state = emptyState()
  applyEvent(state, { type: 'agent.joined', agent: old, why: '', seq: 1, at: '' } as any)
  assert.equal(state.agents.get(old.id)!.model, 'sonnet')
})

test('only the listed models can be picked', () => {
  assert.ok(claudeModels.every(({ id }) => isClaudeModel(id)))
  for (const wrong of ['gpt', '', null, { id: 'opus' }, '--help']) assert.ok(!isClaudeModel(wrong as string))
})

test('a recording keeps the extra jobs and the agents, and plays back', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'recording-'))
  t.after(() => rmSync(folder, { recursive: true }))
  const file = join(folder, 'run.json')
  const about = { request: 'A poll', needs: ['backend' as const], agents: [{ name: 'Vault', owner: 'N', goodAt: 'Servers', model: 'opus' as const }] }
  const question: Ask = { step: 'write-server', model: 'opus', system: '', prompt: '', signal }
  const text = await new RecordingModel(new Listening(), file, about).ask(question)
  const replay = new ReplayModel(file)
  assert.deepEqual(replay.about, about)
  assert.equal(await replay.ask(question), text)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).answers[0].model, 'opus')
})
