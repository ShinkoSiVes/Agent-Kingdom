import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isClaudeModel, usualModel } from '../public/claude-models.js'
import type { ClaudeModelId } from './types.ts'

export interface DeviceAgent {
  name: string
  goodAt: string
  model: ClaudeModelId
}

// Claude Code keeps a person's own agents here, one text file for each
const usualFolder = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'agents')

// Reads the agents somebody already made on this computer. Nothing is changed, and nobody joins until you add them
export async function findDeviceAgents(folder = usualFolder()): Promise<DeviceAgent[]> {
  const files = await readdir(folder).catch(() => [])
  const found = await Promise.all(files.filter((file) => file.endsWith('.md')).slice(0, 50).map(async (file) =>
    readCard(await readFile(join(folder, file), 'utf8').catch(() => ''))))
  return found.filter((agent) => agent !== null).sort((a, b) => a.name.localeCompare(b.name))
}

// The file starts with a few settings between two lines of ---. The rest is for Claude Code to read
export function readCard(file: string): DeviceAgent | null {
  const [, settings] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(file) ?? []
  if (settings === undefined) return null
  const read = (key: string) => {
    // A long value may go on over the next, indented lines
    const value = new RegExp(`^${key}:[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)`, 'm').exec(settings)?.[1] ?? ''
    return value.replace(/^[>|][+-]?\s*/, '').replace(/\s+/g, ' ').trim().replace(/^(["'])(.*)\1$/, '$2')
  }
  // Its exact name, because Claude Code starts the agent by that name
  const name = read('name')
  if (!/^[a-z0-9]+([ _-][a-z0-9]+)*$/i.test(name) || name.length > 40) return null
  const model = read('model').toLowerCase().match(/haiku|sonnet|opus/)?.[0]
  return { name, goodAt: shorten(read('description'), 80), model: (isClaudeModel(model) ? model : usualModel) as ClaudeModelId }
}

// Cuts at the last whole word that fits
function shorten(text: string, longest: number): string {
  if (text.length <= longest) return text
  const cut = text.slice(0, longest + 1)
  return (cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : text.slice(0, longest)).trim()
}
