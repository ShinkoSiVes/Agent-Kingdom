// Runs inside a separate, locked-down process: one call, one answer. It never sees the expected
// answer, so the code being tested cannot print a fake pass
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { lockDown } from './lockdown.mjs'

const [file, callFile] = process.argv.slice(2)
const { fn, args } = JSON.parse(readFileSync(callFile, 'utf8'))
const write = process.stdout.write.bind(process.stdout)
const address = pathToFileURL(file).href
lockDown(address)

try {
  const code = await import(address)
  if (typeof code[fn] !== 'function') throw new Error(`there is no function called ${fn}`)
  write(JSON.stringify({ ok: true, value: (await code[fn](...args)) ?? null }))
} catch (error) {
  write(JSON.stringify({ ok: false, error: String(error?.message ?? error) }))
}
