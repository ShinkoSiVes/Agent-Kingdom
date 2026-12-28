// The web server inside every packed app. It needs nothing but Node.js.
// PORT, HOST and DATA_DIR can be set from outside
import { mkdirSync, existsSync, readFileSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { lockDown } from './lockdown.mjs'

const here = import.meta.dirname
const app = JSON.parse(readFileSync(join(here, 'app.json'), 'utf8'))
// The app's own code was written by an AI, so it gets no network, files or imports
const { console, process } = globalThis
if (app.actions.length) lockDown('./server-logic.js')
const logic = app.actions.length ? await import('./server-logic.js') : {}
const dataFolder = process.env.DATA_DIR || join(here, 'data')
const dataFile = join(dataFolder, 'data.json')

// Only these files can be opened from outside. The server's code and the saved data cannot
const script = 'text/javascript; charset=utf-8'
const files = { '/': ['index.html', 'text/html; charset=utf-8'], '/logic.js': ['logic.js', script], ...(app.actions.length && { '/api.js': ['api.js', script] }) }
const safety = { 'content-security-policy': "default-src 'self' 'unsafe-inline'; frame-ancestors 'self'", 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' }

class BadRequest extends Error {}

// One request at a time, so two people cannot overwrite each other
let line = Promise.resolve()
function run(action, input) {
  const now = line.then(async () => {
    const data = existsSync(dataFile) ? JSON.parse(await readFile(dataFile, 'utf8')) : app.start
    const result = await logic[action](data, input)
    if (!result?.data || typeof result.data !== 'object') throw new Error('The answer had no data')
    const saved = JSON.stringify(result.data)
    if (saved.length > 1_000_000) throw new BadRequest('The app is full')
    // Written next to it first, so a crash halfway never leaves a broken file
    await writeFile(`${dataFile}.new`, saved)
    await rename(`${dataFile}.new`, dataFile)
    return result.reply ?? null
  })
  line = now.catch(() => {})
  return now
}

async function readInput(req) {
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > 30_000) throw new BadRequest('Too long')
  }
  try { return JSON.parse(raw || '{}') } catch { throw new BadRequest('That is not JSON') }
}

const server = createServer(async (req, res) => {
  const send = (status, type, body) => res.writeHead(status, { ...safety, 'content-type': type }).end(body)
  const answer = (status, value) => send(status, 'application/json; charset=utf-8', JSON.stringify(value))
  try {
    const { pathname } = new URL(req.url, 'http://app')
    const action = pathname.match(/^\/api\/(\w+)$/)?.[1]
    if (req.method === 'POST' && app.actions.includes(action)) {
      // Browsers say which website a request comes from. Other websites are refused
      const { origin, host } = req.headers
      if (origin && origin.replace(/^https?:\/\//, '') !== host) return answer(403, { error: 'Only the app itself may do this' })
      return answer(200, await run(action, await readInput(req)))
    }
    const file = Object.hasOwn(files, pathname) && req.method === 'GET' && files[pathname]
    if (!file) return answer(404, { error: 'Not found' })
    send(200, file[1], await readFile(join(here, file[0])))
  } catch (error) {
    if (error instanceof BadRequest) return answer(400, { error: error.message })
    console.error(error)
    answer(500, { error: 'Something went wrong' })
  }
})

mkdirSync(dataFolder, { recursive: true })
server.listen(Number(process.env.PORT ?? 3000), process.env.HOST || '0.0.0.0', () => console.log(`Listening on port ${server.address().port}`))
process.on('SIGTERM', () => server.close(() => process.exit(0)))
