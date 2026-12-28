import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openKingdom } from '../src/kingdom.ts'
import type { Ask, Model } from '../src/model.ts'
import { settings } from '../src/settings.ts'

const topic = 'Research for more modern designs when implementing a landing page'

// Answers every question with the same notes, and keeps what it was asked
class Notes implements Model {
  readonly label = 'test'
  readonly asked: Ask[] = []
  private readonly answer: unknown
  constructor(answer: unknown = { points: ['Use one big heading', 'Leave more space'] }) { this.answer = answer }
  async ask(question: Ask): Promise<string> {
    await new Promise((resolve) => setTimeout(resolve, 20))
    question.signal.throwIfAborted()
    this.asked.push(question)
    return JSON.stringify(this.answer)
  }
}

function start(choice: 'keep' | 'drop' | null = 'keep') {
  const kingdom = openKingdom(null)
  kingdom.log.listen((event) => {
    if (choice && event.type === 'scroll.opened') setImmediate(() => kingdom.controls.answer(event.scroll.id, choice))
  })
  return { ...kingdom, pixel: kingdom.registry.byName('Pixel')! }
}

test('kept notes are used at the next step, and studying gives no stars or permissions', async () => {
  const { library, pixel, log } = start()
  const model = new Notes()
  await library.study(pixel.id, topic, model)
  assert.deepEqual(pixel.notes, [{ topic, points: ['Use one big heading', 'Leave more space'] }])
  assert.equal(pixel.status, 'free')
  assert.equal(pixel.stars, settings.stars.start)
  assert.deepEqual(pixel.allowedTo, [])
  await library.study(pixel.id, 'Something else', model)
  assert.match(model.asked[1]!.system, /Leave more space/)
  assert.ok(!log.events.some(({ type }) => type === 'stars.changed'))
  library.forget(pixel.id, topic)
  assert.deepEqual(pixel.notes.map((note) => note.topic), ['Something else'])
})

test('nothing is learned without your yes', async () => {
  const { library, pixel } = start('drop')
  await library.study(pixel.id, topic, new Notes())
  assert.deepEqual(pixel.notes, [])
  assert.equal(pixel.status, 'free')
})

test('an agent that studies cannot be hired, and only a free one can be sent', async () => {
  const { library, registry, controls, pixel } = start(null)
  const studying = library.study(pixel.id, topic, new Notes())
  assert.equal(pixel.status, 'studying')
  assert.ok(!registry.search('front-end').some(({ id }) => id === pixel.id))
  await assert.rejects(library.study(pixel.id, 'More', new Notes()), /not free/)
  controls.exile(pixel.id)
  await studying
  assert.equal(pixel.status, 'exiled')
  assert.deepEqual(pixel.notes, [])
})

test('STOP works in the library, and letting go carries on with the study', async () => {
  const { library, controls, pixel } = start()
  const studying = library.study(pixel.id, topic, new Notes())
  await new Promise((resolve) => setTimeout(resolve, 5))
  controls.stopAll()
  assert.equal(pixel.status, 'stopped')
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.deepEqual(pixel.notes, [])
  controls.resumeAll()
  assert.equal(pixel.status, 'studying')
  await studying
  assert.equal(pixel.notes.length, 1)
})

test('useless notes bring the agent back empty-handed, and the shelf has a limit', async () => {
  const { library, pixel, log } = start()
  await library.study(pixel.id, topic, new Notes({ points: 'none' }))
  assert.deepEqual(pixel.notes, [])
  assert.match(log.events.at(-1)!.why, /without notes/)
  for (let i = 0; i < settings.maxTopics; i++) await library.study(pixel.id, `Topic ${i}`, new Notes())
  await assert.rejects(library.study(pixel.id, 'One more', new Notes()), /Remove one first/)
})
