import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { findDeviceAgents, readCard } from '../src/device-agents.ts'

test('an agent file becomes a card that fits the form', () => {
  const card = readCard('---\r\nname: page-painter\r\ndescription: "Makes calm web pages. Use it for front end work."\r\nmodel: claude-opus-5-6\r\ntools: Bash\r\n---\r\n\r\nYou are careful.\r\nAsk first.\r\n')!
  assert.deepEqual(card, { name: 'Page Painter', goodAt: 'Makes calm web pages. Use it for front end work.', style: 'Makes calm web pages. Use it for front end work. You are careful. Ask first.', model: 'opus' })
})

test('long and unusual files are cut to size, and files that are no agent are skipped', () => {
  const card = readCard(`---\nname: a-really-long-agent-name\ndescription: >\n  First line\n  second line\nmodel: inherit\n---\n${'word '.repeat(400)}`)!
  assert.equal(card.name, 'A Really Long')
  assert.equal(card.goodAt, 'First line second line')
  assert.equal(card.model, 'sonnet')
  assert.ok(card.style.length <= 600 && card.style.endsWith('word'))
  assert.equal(readCard('# Just notes'), null)
  assert.equal(readCard('---\ndescription: no name\n---\nHello'), null)
})

test('only agent files in the folder are found, and a missing folder gives an empty list', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'kingdom-test-'))
  try {
    writeFileSync(join(folder, 'b.md'), '---\nname: bee\n---\nBuzz')
    writeFileSync(join(folder, 'a.md'), '---\nname: ant\n---\nCarry')
    writeFileSync(join(folder, 'secret.txt'), '---\nname: secret\n---\n')
    assert.deepEqual((await findDeviceAgents(folder)).map(({ name }) => name), ['Ant', 'Bee'])
    assert.deepEqual(await findDeviceAgents(join(folder, 'nowhere')), [])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
