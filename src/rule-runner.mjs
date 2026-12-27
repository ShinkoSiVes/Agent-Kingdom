// Runs inside a separate, locked-down process. It never sees the expected answers,
// so the code being tested cannot print a fake pass
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [file, callsFile] = process.argv.slice(2)
const calls = JSON.parse(readFileSync(callsFile, 'utf8'))
const write = process.stdout.write.bind(process.stdout)
console.log = console.error = console.warn = () => {}

const outputs = []
try {
  const code = await import(pathToFileURL(file).href)
  for (const { fn, args } of calls) {
    try {
      if (typeof code[fn] !== 'function') throw new Error(`there is no function called ${fn}`)
      const value = await code[fn](...args)
      outputs.push({ ok: true, value: value === undefined ? null : value })
    } catch (error) {
      outputs.push({ ok: false, error: String(error?.message ?? error) })
    }
  }
  write(JSON.stringify({ outputs }))
} catch (error) {
  write(JSON.stringify({ crash: String(error?.message ?? error) }))
}
