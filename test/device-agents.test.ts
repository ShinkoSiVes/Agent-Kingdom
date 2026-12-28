import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { findDeviceAgents, readCard } from '../src/device-agents.ts'
import { openKingdom } from '../src/kingdom.ts'
import { claudeArgs } from '../src/model.ts'

test('an agent keeps its exact name, and files that are no agent are skipped', () => {
  assert.deepEqual(readCard('---\r\nname: page-painter\r\ndescription: "Makes calm web pages."\r\nmodel: claude-opus-5-6\r\n---\r\nYou are careful.'), { name: 'page-painter', goodAt: 'Makes calm web pages.', model: 'opus' })
  const long = readCard(`---\nname: x\ndescription: >\n  First line\n  ${'word '.repeat(40)}\nmodel: inherit\n---\n`)!
  assert.ok(long.goodAt.startsWith('First line word') && long.goodAt.length <= 80)
  assert.equal(long.model, 'sonnet')
  for (const file of ['# Just notes', '---\ndescription: no name\n---\nHi', '---\nname: --tools\n---\nHi']) assert.equal(readCard(file), null)
})

test('your own agent runs as itself and can only read its skills', () => {
  const ask = { step: 'write-page', model: 'opus' as const, system: 'rules' }
  const own = claudeArgs({ ...ask, device: 'page-painter' })
  assert.equal(own[own.indexOf('--agent') + 1], 'page-painter')
  assert.equal(own[own.indexOf('--tools') + 1], 'Skill')
  assert.match(own[own.indexOf('--settings') + 1]!, /"disableAllHooks":true,"disableSkillShellExecution":true/)
  const made = claudeArgs(ask)
  assert.equal(made[made.indexOf('--tools') + 1], '')
  assert.ok(made.includes('--safe-mode') && !made.includes('--agent'))
})

test('agents can be renamed, old names stay reserved, and your own agents keep their name', () => {
  const { registry, controls } = openKingdom(null)
  const brick = registry.byName('Brick')!.id
  const rename = (id: string, name: string) => registry.edit(id, '', 'decides', undefined, undefined, undefined, name)
  rename(brick, 'Mason')
  assert.equal(registry.get(brick).name, 'Mason')
  assert.throws(() => registry.join({ name: 'Br1ck', owner: 'x', goodAt: '' }, 'test'), /looks too much like Brick/)
  assert.throws(() => rename(registry.byName('Pixel')!.id, 'mason'), /looks too much like Mason/)
  rename(brick, 'Brick')
  const own = { name: 'crystal-lake', device: 'crystal-lake', owner: 'x', goodAt: '' }
  const { id } = registry.join(own, 'test')
  assert.throws(() => rename(id, 'Other'), /name on your computer/)
  assert.throws(() => registry.join(own, 'test'), /already taken/)
  controls.exile(id)
  assert.equal(registry.join(own, 'test').name, 'crystal-lake')
})

test('only agent files in the folder are found, and a missing folder gives an empty list', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'kingdom-test-'))
  try {
    writeFileSync(join(folder, 'b.md'), '---\nname: bee\n---\nBuzz')
    writeFileSync(join(folder, 'a.md'), '---\nname: ant\n---\nCarry')
    writeFileSync(join(folder, 'secret.txt'), '---\nname: secret\n---\n')
    assert.deepEqual((await findDeviceAgents(folder)).map(({ name }) => name), ['ant', 'bee'])
    assert.deepEqual(await findDeviceAgents(join(folder, 'nowhere')), [])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
