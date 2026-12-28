import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { settings } from './settings.ts'
import type { Blueprint, RuleResult } from './types.ts'

// What the deploy agent writes. All other files of a packed app are the same for every app
export interface PackWork {
  dockerfile: string
  guide: string
}

export type AppFiles = Record<string, string>

// Collects everything a finished app needs to run on its own, on any computer with Node.js
export async function appFiles(folder: string, blueprint: Blueprint, work?: PackWork): Promise<AppFiles> {
  const read = (name: string) => readFile(join(folder, name), 'utf8')
  const name = blueprint.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app'
  const { server } = blueprint
  return {
    'index.html': await read('index.html'),
    'logic.js': await read('logic.js'),
    ...(server && { 'api.js': await read('api.js'), 'server-logic.js': await read('server-logic.js') }),
    'server.mjs': await readFile(join(import.meta.dirname, 'app-server.mjs'), 'utf8'),
    'lockdown.mjs': await readFile(join(import.meta.dirname, 'lockdown.mjs'), 'utf8'),
    'app.json': JSON.stringify({ actions: server?.actions.map((action) => action.name) ?? [], start: server?.start ?? {} }, null, 2),
    'package.json': JSON.stringify({ name, version: '1.0.0', private: true, type: 'module', engines: { node: '>=22.15' }, scripts: { start: 'node server.mjs' } }, null, 2),
    '.dockerignore': 'data\n',
    Dockerfile: work?.dockerfile ?? (await read('Dockerfile')),
    'README.md': work?.guide ?? (await read('README.md'))
  }
}

// What the guard checks. The deploy agent sees this list too, so it knows what counts
export const packChecks = (blueprint: Blueprint): Record<string, string> => ({
  starts: 'The packed app starts',
  page: 'It serves the page and its code',
  ...(blueprint.server && { server: 'The server answers, and keeps its data after a restart', private: 'The server code and the saved data cannot be opened from outside' }),
  dockerfile: 'The Dockerfile starts from the official Node.js 24 image, runs only server.mjs as the user "node" and downloads nothing else',
  ...(blueprint.server && { 'data-folder': 'The Dockerfile sets DATA_DIR to a folder that belongs to the user "node"' }),
  guide: `The guide explains npm start and PORT${blueprint.server ? ', and that DATA_DIR must be kept' : ''}`
})

// Starts the packed app for real, in a locked-down process, and uses it like a visitor would
export async function tryApp(files: AppFiles, blueprint: Blueprint): Promise<RuleResult[]> {
  const found: Record<string, string | null> = { ...checkText(files, blueprint) }
  const folder = await mkdtemp(join(tmpdir(), 'kingdom-app-'))
  try {
    await mkdir(join(folder, 'data'))
    for (const [name, text] of Object.entries(files)) await writeFile(join(folder, name), text)
    const first = await visit(folder, async (address) => {
      found.starts = null
      const wrong = []
      for (const path of ['/', '/logic.js', ...(blueprint.server ? ['/api.js'] : [])]) {
        const { status } = await get(address + path)
        if (status !== 200) wrong.push(`${path} gave ${status}`)
      }
      found.page = wrong.join(', ') || null
      if (!blueprint.server) return
      const open = []
      for (const path of ['/server-logic.js', '/data/data.json', '/app.json', '/%2e%2e/package.json']) if ((await get(address + path)).status !== 404) open.push(path)
      found.private = open.length ? `${open.join(', ')} can be opened` : null
      for (const { name } of blueprint.server.actions) {
        const { status } = await get(`${address}/api/${name}`, '{}')
        if (status !== 200) found.server = `${name} gave ${status} for an empty request`
      }
      return readFile(join(folder, 'data', 'data.json'), 'utf8')
    })
    if (blueprint.server && !found.server) {
      // A second start on the same folder must carry on with what was saved
      const again = await visit(folder, async () => readFile(join(folder, 'data', 'data.json'), 'utf8'))
      found.server = first === again ? null : 'The saved data was lost after a restart'
    }
  } catch (error) {
    const problem = error instanceof Error ? error.message : 'It did not work'
    for (const id of ['starts', 'page', 'server', 'private']) if (found[id] === undefined) found[id] = problem
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
  return Object.entries(packChecks(blueprint)).map(([ruleId, text]) => {
    const problem = found[ruleId]
    return { ruleId, text, passed: problem === null, detail: problem ?? (problem === null ? 'Correct' : 'Not checked') }
  })
}

// Docker itself is not run here, so the Dockerfile is only read
function checkText({ Dockerfile: docker = '', 'README.md': guide = '' }: AppFiles, blueprint: Blueprint): Record<string, string | null> {
  const lines = docker.replace(/\\\r?\n/g, ' ').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
  const has = (pattern: RegExp) => lines.some((line) => pattern.test(line))
  const all = (name: string) => lines.filter((line) => line.toUpperCase().startsWith(`${name} `))
  // Only what this app needs, so a Dockerfile cannot bring in another image or start something else
  const strange = lines.find((line) => !/^(FROM|WORKDIR|COPY|ENV|RUN|USER|EXPOSE|VOLUME|LABEL|CMD)\s/i.test(line))
  const wrong = [
    /^\s*#\s*syntax\s*=/im.test(docker) && 'it must not load another Dockerfile version',
    strange && `it must not use ${strange.split(/\s/)[0]}`,
    has(/^COPY\b.*--from/i) && 'it must not copy from another image',
    has(/NODE_OPTIONS/i) && 'it must not change how Node.js starts',
    all('RUN').some((line) => !line.slice(4).split('&&').every((part) => /^\s*(mkdir|chown|chmod)\s[^;|`$<>&]*$/.test(part))) && 'RUN may only use mkdir, chown and chmod',
    !/^FROM\s+node:24[\w.-]*$/i.test(lines[0] ?? '') && 'it must start with FROM node:24',
    lines.filter((line) => /^FROM\b/i.test(line)).length > 1 && 'it must use one image',
    (all('CMD').length !== 1 || !/^CMD\s+(\[\s*"node"\s*,\s*"(\.\/)?server\.mjs"\s*\]|node\s+(\.\/)?server\.mjs)$/i.test(all('CMD')[0]!)) && 'CMD must run server.mjs and nothing else',
    !/^USER\s+node(:node)?$/i.test(all('USER').at(-1) ?? '') && 'it must end as USER node',
    has(/^ADD\b|\b(curl|wget|npm|npx|apt|apk|git)\b/i) && 'it must not download or install anything'
  ].filter(Boolean)
  const missing = ['npm start', 'PORT', ...(blueprint.server ? ['DATA_DIR'] : [])].filter((word) => !guide.includes(word))
  return {
    dockerfile: wrong.join(', ') || null,
    'data-folder': has(/DATA_DIR/) && has(/chown\b.*\bnode/i) ? null : 'it must set DATA_DIR and give that folder to the user node',
    guide: missing.length ? `it does not mention ${missing.join(', ')}` : null
  }
}

async function get(address: string, body?: string): Promise<{ status: number }> {
  const response = await fetch(address, { method: body ? 'POST' : 'GET', ...(body && { body }), signal: AbortSignal.timeout(settings.codeTimeLimitMs) })
  await response.arrayBuffer()
  return { status: response.status }
}

// Runs the app only as long as the visit takes. It can read its own folder, write its data and nothing else
async function visit<T>(folder: string, use: (address: string) => Promise<T>): Promise<T> {
  const data = join(folder, 'data')
  const app = spawn(process.execPath, ['--permission', `--allow-fs-read=${folder}`, `--allow-fs-write=${data}`, 'server.mjs'], {
    cwd: folder, env: { PORT: '0', HOST: '127.0.0.1', DATA_DIR: data }, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
  })
  const closed = new Promise<void>((resolve) => app.once('close', () => resolve()))
  try {
    const port = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('It did not start in time')), settings.codeTimeLimitMs)
      app.stdout.on('data', (text) => {
        const found = String(text).match(/port (\d+)/)?.[1]
        if (found) { clearTimeout(timer); resolve(found) }
      })
      app.once('error', reject)
      app.once('close', () => { clearTimeout(timer); reject(new Error('It stopped right after starting')) })
    })
    return await use(`http://127.0.0.1:${port}`)
  } finally {
    app.kill()
    await closed
  }
}
