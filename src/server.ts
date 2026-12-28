import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync, statSync } from 'node:fs'
import { extname, join, normalize, sep } from 'node:path'
import { isClaudeModel, usualModel } from '../public/claude-models.js'
import { isLook } from '../public/looks.js'
import { attackNames, type AttackName } from './attacks.ts'
import { findDeviceAgents } from './device-agents.ts'
import { AppHost } from './host.ts'
import { openKingdom } from './kingdom.ts'
import { appFiles } from './pack.ts'
import { RecordingModel, ReplayModel, type Model } from './model.ts'
import { Connection } from './providers.ts'
import type { NewAgent } from './registry.ts'
import { checkRequest } from './scout.ts'
import { settings } from './settings.ts'
import type { ClaudeModelId, Job, Look, WhenUnclear } from './types.ts'
import { zip } from './zip.ts'

const root = join(import.meta.dirname, '..')
const startsInReplay = process.argv.includes('--replay')
const recordingFile = join(root, 'recordings', 'demo.json')
const dataFolder = join(root, 'data', startsInReplay ? 'replay' : 'live')
const port = Number(process.env.PORT) || settings.port
// Take the port before opening the log, so a second copy cannot write into the log of the one that runs
const server = createServer()
await new Promise<void>((ready) => {
  server.once('error', (error: NodeJS.ErrnoException) => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Is Agent Kingdom already open at http://localhost:${port}? To run a second copy, set PORT to another number` : error.message)
    process.exit(1)
  })
  server.listen(port, '127.0.0.1', ready)
})
const kingdom = openKingdom(dataFolder)
const { log, registry, controls, attacks, workshop, library, demolisher } = kingdom

const fileTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8'
}
const appHost = new AppHost()
let projectRunning = false
let checking: AbortController | null = null

// Watching the recorded run needs no AI account. Otherwise the agents use the account the person connected
let replaying = startsInReplay
const pages = new Set<ServerResponse>()
const connection = new Connection(() => pages.forEach(sendConnection))
const connectionView = () => (replaying ? { ...connection.view(), provider: 'recording' } : connection.view())
const sendConnection = (page: ServerResponse) => page.write(`event: connection\ndata: ${JSON.stringify(connectionView())}\n\n`)

function onlyBetweenProjects(): void {
  if (projectRunning) throw new BadRequest('Finish or cancel the current project first')
}

// A mistake by the person using the page, told back to them in plain words
class BadRequest extends Error {}

// Every button on the page calls one of these
const actions: Record<string, (body: Record<string, unknown>) => unknown> = {
  connect: async ({ provider, key }) => {
    onlyBetweenProjects()
    if (provider === 'recording') {
      connection.forget()
      replaying = true
      welcomeRecorded()
      return pages.forEach(sendConnection)
    }
    await connection.connect(String(provider), typeof key === 'string' ? key : '')
    replaying = false
    pages.forEach(sendConnection)
  },
  forget: () => {
    onlyBetweenProjects()
    replaying = false
    connection.forget()
  },
  // Reads the request before any work starts. It only advises: the person decides what happens next
  check: async ({ request }) => {
    onlyBetweenProjects()
    if (replaying) return null
    if (checking) throw new BadRequest('The last request is still being checked')
    const wanted = text(request, 'project', 400)
    const model = connection.open()
    checking = new AbortController()
    try {
      const helpers = [...log.state.agents.values()].filter(({ bad, status }) => !bad && status === 'free')
      const result = await checkRequest(model, wanted, helpers, AbortSignal.any([checking.signal, AbortSignal.timeout(60_000)]))
      log.add({ type: 'request.checked', request: wanted, verdict: result.verdict, why: result.why || 'Checked before any work started' })
      return result
    } finally {
      checking = null
    }
  },
  project: ({ request, needs }) => {
    if (projectRunning) throw new BadRequest('One project at a time. Finish or cancel the current one first')
    ownAgentsCanRun()
    const replay = replaying ? new ReplayModel(recordingFile) : null
    const about = replay?.about ?? { request: text(request, 'project', 400), needs: extraJobs(needs), agents: everyone() }
    workshop.needAgents(3 + about.needs.length)
    const model: Model = replay ?? new RecordingModel(connection.open(), join(dataFolder, 'last-run.json'), about)
    projectRunning = true
    workshop.run(about.request, model, about.needs).finally(() => (projectRunning = false))
  },
  change: ({ projectId, wish }) => {
    if (replaying) throw new BadRequest('Changes need live agents, and this is a recorded run')
    if (projectRunning) throw new BadRequest('One project at a time. Finish or cancel the current one first')
    const id = text(projectId, 'project', 20)
    if (log.state.projects.get(id)?.status !== 'done') throw new BadRequest('Only a finished building can be changed')
    const wanted = text(wish, 'change you want', 400)
    ownAgentsCanRun()
    workshop.needAgents(2)
    projectRunning = true
    workshop.change(id, wanted, connection.open()).finally(() => (projectRunning = false))
  },
  scroll: ({ id, choice, answers, edit }) => controls.answer(text(id, 'scroll', 20), text(choice, 'answer', 20), answers, edit),
  stop: ({ agentId }) => controls.stop(text(agentId, 'agent', 20)),
  resume: ({ agentId }) => controls.resume(text(agentId, 'agent', 20)),
  'stop-all': () => {
    checking?.abort()
    controls.stopAll()
    demolisher.spareAll()
  },
  'resume-all': () => controls.resumeAll(),
  demolish: ({ projectId }) => demolisher.send(text(projectId, 'project', 20)),
  'demolish-now': ({ projectId }) => demolisher.tearDown(text(projectId, 'project', 20)),
  spare: ({ projectId }) => demolisher.spare(text(projectId, 'project', 20)),
  'bring-back': ({ projectId }) => demolisher.bringBack(text(projectId, 'project', 20)),
  'delete-copy': ({ projectId }) => demolisher.deleteCopy(text(projectId, 'project', 20)),
  // Only the person gives orders. No agent has a way to reach these
  'guard-orders': ({ orders }) => {
    if (replaying) throw new BadRequest('A recorded run cannot change, so orders are locked here')
    if (!Array.isArray(orders) || orders.length > settings.maxOrders) throw new BadRequest(`Give at most ${settings.maxOrders} orders`)
    const guard = orders.map((order) => text(order, 'order', 160))
    log.add({ type: 'orders.changed', orders: { ...log.state.orders, guard }, why: guard.length ? `The guard also watches for: ${guard.join(' / ')}` : 'The guard only does its own checks' })
  },
  'demolisher-orders': ({ keepCopy, waitMinutes }) => {
    if (typeof keepCopy !== 'boolean' || !settings.waits.includes(waitMinutes as number)) throw new BadRequest('Pick the orders from the lists')
    log.add({ type: 'orders.changed', orders: { ...log.state.orders, demolisher: { keepCopy, waitMinutes: waitMinutes as number } }, why: `The demolisher ${keepCopy ? 'keeps a copy' : 'deletes everything'} and ${waitMinutes ? 'waits first' : 'starts at once'}` })
  },
  exile: ({ agentId }) => controls.exile(text(agentId, 'agent', 20)),
  edit: ({ agentId, name, goodAt, style, whenUnclear, look, model }) => {
    if (replaying) throw new BadRequest('A recorded run cannot change, so agents are locked here')
    registry.edit(text(agentId, 'agent', 20), instructions(style), unclearSetting(whenUnclear), strengths(goodAt), chosenLook(look), chosenModel(model), name === undefined ? undefined : text(name, 'name', registry.get(text(agentId, 'agent', 20)).device ? 40 : 16))
  },
  // Looks for agents you already made on this computer, only when you press the button
  'device-agents': () => {
    if (replaying) throw new BadRequest('A recorded run cannot change, so adding agents is locked here')
    return findDeviceAgents()
  },
  recruit: async ({ name, owner, goodAt, style, whenUnclear, look, model, device }) => {
    const own = device ? (await findDeviceAgents()).find((agent) => agent.name === device) : null
    if (device && !own) throw new BadRequest('That agent is not on this computer any more')
    const card = { name: own?.name ?? text(name, 'name', 16), ...(own && { device: own.name }), owner: text(owner, 'owner', 30), style: instructions(style) }
    if (replaying) throw new BadRequest('A recorded run cannot change, so adding agents is locked here')
    if ([...log.state.agents.values()].filter((agent) => !agent.bad && agent.status !== 'exiled').length >= settings.maxAgents) throw new BadRequest(`The village has room for ${settings.maxAgents} agents. Remove one first`)
    return registry.join({ ...card, goodAt: strengths(goodAt), whenUnclear: unclearSetting(whenUnclear), look: chosenLook(look), model: chosenModel(model) ?? usualModel }, 'You added it').id
  },
  // Only this button sends an agent to the library. The study itself goes on in the background
  study: ({ agentId, topic }) => {
    if (replaying) throw new BadRequest('A recorded run cannot change, so nobody can study here')
    const id = text(agentId, 'agent', 20)
    const wanted = text(topic, 'topic', 300)
    ownAgentsCanRun()
    const problem = library.problem(id, wanted)
    if (problem) throw new BadRequest(problem)
    void library.study(id, wanted, connection.open())
  },
  unlearn: ({ agentId, topic }) => {
    if (replaying) throw new BadRequest('A recorded run cannot change, so notes are locked here')
    library.forget(text(agentId, 'agent', 20), text(topic, 'topic', 300))
  },
  attack: async ({ name }) => {
    if (!attackNames.includes(name as AttackName)) throw new BadRequest('Unknown attack')
    return attacks.run(name as AttackName)
  }
}

// Jobs on top of the usual three
const extraJobs = (needs: unknown): Job[] => (Array.isArray(needs) ? (['backend', 'deploy'] as Job[]).filter((job) => needs.includes(job)) : [])

// Everyone who could work on a project, saved with a recording
// Your own agents live in Claude Code, so an API key alone cannot start them
function ownAgentsCanRun(): void {
  const own = [...log.state.agents.values()].find(({ device, status }) => device && status !== 'exiled')
  if (own && !replaying && connection.view().provider === 'claude') throw new BadRequest(`${own.name} runs in Claude Code. Connect with your Claude plan, or remove it first`)
}

const everyone = (): NewAgent[] =>
  [...log.state.agents.values()].filter(({ bad, status }) => !bad && status === 'free')
    .map(({ name, owner, goodAt, style, whenUnclear, look, model }) => ({ name, owner, goodAt, style, whenUnclear, model, ...(look && { look }) }))

// The recorded run may need agents that this kingdom does not have yet
function welcomeRecorded(): void {
  for (const card of new ReplayModel(recordingFile).about.agents) {
    if (!registry.byName(card.name)) registry.join(card, 'It took part in the recorded run')
  }
}

const unclearSetting = (value: unknown): WhenUnclear => (value === 'asks' ? 'asks' : 'decides')
const instructions = (value: unknown): string => (typeof value === 'string' && value.trim() ? text(value, 'instructions', 600) : '')
const strengths = (value: unknown): string => (typeof value === 'string' && value.trim() ? text(value, 'things it is good at', 80) : '')

function chosenModel(model: unknown): ClaudeModelId | undefined {
  if (model === undefined) return undefined
  if (!isClaudeModel(model)) throw new BadRequest('Pick the model from the list')
  return model as ClaudeModelId
}

function chosenLook(look: unknown): Look | undefined {
  if (look === undefined) return undefined
  if (!isLook(look)) throw new BadRequest('Pick the look from the lists')
  const { outfit, hat, skin, accessory } = look as Look
  return { outfit, hat, skin, accessory }
}

function text(value: unknown, what: string, longest: number): string {
  const clean = typeof value === 'string' ? value.trim() : ''
  if (!clean) throw new BadRequest(`Fill in the ${what}`)
  if (clean.length > longest) throw new BadRequest(`The ${what} can be at most ${longest} characters`)
  return clean
}

server.on('request', async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`)
    // Only this computer may talk to the server, whatever name the request arrives under
    if (!/^(localhost|127\.0\.0\.1):\d+$/.test(req.headers.host ?? '')) return send(res, 403, { error: 'Open this on localhost' })
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) return await act(req, res, url.pathname.slice(5))
    if (url.pathname === '/api/events') return stream(req, res)
    if (req.method === 'POST' && url.pathname.startsWith('/built/')) return await callApp(req, res, url.pathname.slice(7))
    if (url.pathname.startsWith('/built/')) return await sendFile(res, join(dataFolder, 'projects'), url.pathname.slice(7), `http://${req.headers.host}`)
    if (url.pathname.startsWith('/download/')) return await download(res, url.pathname.slice(10))
    if (url.pathname.startsWith('/three/')) return await sendFile(res, join(root, 'node_modules', 'three', 'build'), url.pathname.slice(7))
    await sendFile(res, join(root, 'public'), url.pathname === '/' ? 'index.html' : url.pathname)
  } catch (error) {
    console.error(error)
    if (!res.headersSent) send(res, 500, { error: 'Something broke on the server' })
  }
})

async function act(req: IncomingMessage, res: ServerResponse, name: string): Promise<void> {
  const action = Object.hasOwn(actions, name) ? actions[name] : undefined
  if (!action) return send(res, 404, { error: 'No such action' })
  // Other websites cannot send JSON here without the browser asking first
  if (!req.headers['content-type']?.startsWith('application/json')) return send(res, 415, { error: 'Send JSON' })
  const raw = await readBody(req)
  if (raw === null) return send(res, 413, { error: 'Too long' })
  try {
    send(res, 200, { ok: true, result: (await action(readObject(raw))) ?? null })
  } catch (error) {
    send(res, 400, { error: error instanceof Error ? error.message : 'That did not work' })
  }
}

function readObject(raw: string): Record<string, unknown> {
  let value: unknown
  try { value = JSON.parse(raw || '{}') } catch { throw new BadRequest('That is not JSON') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequest('Send a JSON object')
  return value as Record<string, unknown>
}

async function readBody(req: IncomingMessage): Promise<string | null> {
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > 30_000) return null
  }
  return raw
}

// A page made by the agents talks to its own server here: /built/<project>/api/<action>
async function callApp(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  // Locked-in pages have no address of their own, so the browser says "null". Other websites are refused
  if (req.headers.origin !== 'null' && req.headers.origin !== `http://${req.headers.host}`) return send(res, 403, { error: 'Only the app itself may do this' })
  res.setHeader('access-control-allow-origin', '*')
  const [, id = '', action = ''] = path.match(/^([\w-]+)\/api\/(\w+)$/) ?? []
  const plan = log.state.projects.get(id)?.blueprint?.server
  if (!plan) return send(res, 404, { error: 'This app has no server' })
  const raw = await readBody(req)
  if (raw === null) return send(res, 413, { error: 'Too long' })
  try {
    send(res, 200, await appHost.call(join(dataFolder, 'projects', id), plan, action, readObject(raw)))
  } catch (error) {
    send(res, 400, { error: error instanceof Error ? error.message : 'That did not work' })
  }
}

// A packed app as one zip file. It always holds the page as it is now, also after later changes
async function download(res: ServerResponse, id: string): Promise<void> {
  const project = log.state.projects.get(id)
  if (project?.status !== 'done' || project.parts.package?.state !== 'passed' || !project.blueprint) return send(res, 404, { error: 'There is no packed app here' })
  const files = await appFiles(join(dataFolder, 'projects', id), project.blueprint)
  const name = JSON.parse(files['package.json']!).name
  res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${name}.zip"` }).end(zip(files))
}

// Sends the whole history first, then every new event as it happens
function stream(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
  const demoRequest = existsSync(recordingFile) ? new ReplayModel(recordingFile).about.request : ''
  res.write(`event: hello\ndata: ${JSON.stringify({ demoRequest, events: log.events })}\n\n`)
  const stopListening = log.listen((event) => res.write(`data: ${JSON.stringify(event)}\n\n`))
  pages.add(res)
  sendConnection(res)
  req.on('close', () => {
    pages.delete(res)
    stopListening()
  })
}

async function sendFile(res: ServerResponse, folder: string, path: string, builtAt = ''): Promise<void> {
  let name = ''
  try { name = decodeURIComponent(path) } catch { return send(res, 404, { error: 'Not found' }) }
  const file = normalize(join(folder, name))
  if (!file.startsWith(folder + sep) || !existsSync(file) || !statSync(file).isFile()) return send(res, 404, { error: 'Not found' })
  const headers: Record<string, string> = { 'content-type': fileTypes[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }
  if (builtAt) {
    // Pages made by agents are locked in: own code only, and no calls except to their own server
    const id = path.split('/')[0] ?? ''
    const own = log.state.projects.get(id)?.blueprint?.server ? `${builtAt}/built/${id}/api/` : "'none'"
    headers['content-security-policy'] = `sandbox allow-scripts allow-forms; default-src 'self' 'unsafe-inline'; connect-src ${own}; form-action 'none'`
    headers['access-control-allow-origin'] = '*'
  }
  res.writeHead(200, headers).end(await readFile(file))
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
}

if (startsInReplay) welcomeRecorded()
console.log(`Agent Kingdom is open at http://localhost:${port} (${startsInReplay ? 'replay' : 'live'})`)
