// Takes away everything AI-written code could use to reach outside: the network, other programs,
// files and every import. Call it after our own imports are done, right before that code is loaded
import { registerHooks } from 'node:module'
import { runInNewContext } from 'node:vm'

// The plain JavaScript language, plus a few harmless helpers. All else is removed, so a new
// Node.js feature is locked out by itself
const keep = new Set([
  ...runInNewContext('Object.getOwnPropertyNames(globalThis)'),
  'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'structuredClone', 'crypto', 'atob', 'btoa', 'queueMicrotask'
])

// `allowed` is the only thing that can still be imported: the file with the AI-written code
export function lockDown(allowed) {
  registerHooks({
    resolve(name, context, next) {
      if (name !== allowed) throw new Error('This code may not import anything')
      return next(name, context)
    }
  })
  for (const name of Reflect.ownKeys(globalThis)) {
    if (name === Symbol.toStringTag || keep.has(name) || Reflect.deleteProperty(globalThis, name)) continue
    // Node.js keeps its network client under a name that cannot be deleted, only emptied
    globalThis[name] = undefined
    if (globalThis[name] !== undefined) throw new Error(`Could not take away ${String(name)}`)
  }
  const quiet = () => {}
  globalThis.console = { log: quiet, info: quiet, warn: quiet, error: quiet, debug: quiet }
}
