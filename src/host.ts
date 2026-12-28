import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runAction } from './sandbox.ts'
import type { ServerPlan } from './types.ts'

const biggestData = 1_000_000

// The page of every app with a server uses this file, so agents never write network code themselves
export const apiFile = `// Sends one request to this app's own server and gives back its answer
export async function call(action, input = {}) {
  const response = await fetch(new URL('./api/' + action, import.meta.url), { method: 'POST', body: JSON.stringify(input) })
  const answer = await response.json()
  if (!response.ok) throw new Error(answer.error)
  return answer
}
`

// Runs the server part of the apps the agents built. Their code only gets the saved data and the
// input, in the same locked-down process the guard uses. Reading and saving is done out here
export class AppHost {
  private readonly lines = new Map<string, Promise<unknown>>()

  // One request at a time for each app, so two people cannot overwrite each other's data
  call(folder: string, plan: ServerPlan, action: string, input: unknown): Promise<unknown> {
    const before = this.lines.get(folder) ?? Promise.resolve()
    const now = before.catch(() => {}).then(() => this.run(folder, plan, action, input))
    this.lines.set(folder, now)
    return now
  }

  private async run(folder: string, plan: ServerPlan, action: string, input: unknown): Promise<unknown> {
    const codeFile = join(folder, 'server-logic.js')
    if (!plan.actions.some(({ name }) => name === action)) throw new Error('This app has no such action')
    if (!existsSync(codeFile)) throw new Error('The server of this app is not built yet')
    const dataFile = join(folder, 'data.json')
    const data = existsSync(dataFile) ? JSON.parse(await readFile(dataFile, 'utf8')) : plan.start
    const result = await runAction(await readFile(codeFile, 'utf8'), action, data, input)
    const saved = JSON.stringify(result.data)
    if (saved.length > biggestData) throw new Error('This app has saved too much data')
    if (JSON.stringify(result.reply).length > biggestData) throw new Error('This app gave too long an answer')
    await writeFile(dataFile, saved)
    return result.reply
  }
}
