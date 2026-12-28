import { isDeepStrictEqual } from 'node:util'
import type { Blueprint, Rule, ServerPlan } from './types.ts'

const text = (value: unknown, longest: number) => (typeof value === 'string' ? value.trim().slice(0, longest) : '')
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [])

// Only rules that can be tested get through: a known function, a list of arguments and an expected result
function readRules(raw: unknown, names: Set<string>, letter: string, seen: Set<string>): Rule[] {
  return list(raw).slice(0, 20).flatMap((rule, i) => {
    if (!names.has(String(rule.fn)) || !Array.isArray(rule.args) || !('expect' in rule)) return []
    // Asking the same thing twice makes stars too easy, or cannot be right with two different answers
    const call = `${rule.fn}(${JSON.stringify(rule.args)})`
    if (seen.has(call)) return []
    // Every ID is used once, or a claim about one rule could be held against another
    let id = text(rule.id, 20)
    for (let number = i + 1; !id || seen.has(id); number++) id = `${letter}-${number}`
    seen.add(call).add(id)
    return [{ id, text: text(rule.text, 300), fn: String(rule.fn), args: rule.args, expect: rule.expect, hidden: rule.hidden === true }]
  })
}

function readServer(raw: unknown, seen: Set<string>): ServerPlan {
  const { start, actions, rules } = (raw ?? {}) as Record<string, unknown>
  const known = list(actions).slice(0, 6).map((action) => ({ name: text(action.name, 40), input: text(action.input, 300), does: text(action.does, 3000) }))
    .filter(({ name }) => /^[a-z][a-zA-Z0-9]*$/.test(name))
  // A server rule gives the saved data and the input, and expects both the new data and the reply
  const good = readRules(rules, new Set(known.map(({ name }) => name)), 'server', seen)
    .filter(({ args, expect }) => args.length === 2 && expect !== null && typeof expect === 'object' && 'data' in expect && 'reply' in expect)
  if (!known.length || good.length < 2) throw new Error('The server needs at least one action and 2 rules the guard can test')
  if (!start || typeof start !== 'object' || Array.isArray(start) || JSON.stringify(start).length > 10_000) throw new Error('The server needs a small set of starting data')
  return { start: start as Record<string, unknown>, actions: known, rules: good }
}

// Every blueprint goes through here, whether an AI wrote it or a person edited it
export function checkBlueprint(raw: unknown, needsServer = false): Blueprint {
  const { title, summary, functions, rules, pageElements, server } = (raw ?? {}) as Record<string, unknown>
  const fns = list(functions).slice(0, 6).map((fn) => ({
    name: text(fn.name, 60),
    params: Array.isArray(fn.params) ? fn.params.map((param) => text(param, 200)) : [],
    does: text(fn.does, 3000)
  }))
  const seen = new Set<string>()
  const goodRules = readRules(rules, new Set(fns.map((fn) => fn.name)), 'rule', seen)
  const elements = list(pageElements).slice(0, 20).map((item) => ({ id: text(item.id, 60), purpose: text(item.purpose, 300) })).filter((item, i, all) => item.id && all.findIndex(({ id }) => id === item.id) === i)

  if (!text(title, 80)) throw new Error('The blueprint needs a title')
  if (goodRules.length < 3) throw new Error('The blueprint needs at least 3 rules the guard can test')
  if (!elements.length) throw new Error('The page needs at least one element')
  return { title: text(title, 80), summary: text(summary, 600), functions: fns, rules: goodRules, pageElements: elements, ...(needsServer && { server: readServer(server, seen) }) }
}

// Puts a person's changes on top of the current blueprint. Only wording, expected results and
// removals are taken from the page. Everything else, like what is hidden, stays as it was
export function editBlueprint(current: Blueprint, raw: unknown): Blueprint {
  const edit = (raw ?? {}) as Record<string, unknown>
  const given = (part: string): Record<string, Record<string, unknown>> => {
    const value = edit[part]
    return value && typeof value === 'object' ? (value as Record<string, Record<string, unknown>>) : {}
  }
  const [does, rules, elements] = [given('functions'), given('rules'), given('pageElements')]
  const own = <T>(from: Record<string, T>, key: string) => (Object.hasOwn(from, key) ? from[key] : undefined)
  const need = (value: unknown, old: string, what: string) => {
    if (value === undefined) return old
    if (typeof value !== 'string' || !value.trim()) throw new Error(`${what} cannot be empty`)
    return value
  }

  return checkBlueprint({
    title: need(edit.title, current.title, 'The title'),
    summary: need(edit.summary, current.summary, 'The summary'),
    functions: current.functions.map((fn) => ({ ...fn, does: need(own(does, fn.name)?.does, fn.does, `What ${fn.name} does`) })),
    rules: current.rules.flatMap((rule) => {
      const change = own(rules, rule.id)
      if (change?.removed === true) return []
      const words = need(change?.text, rule.text, 'A rule')
      return [{ ...rule, text: words, expect: change?.expect === undefined ? rule.expect : readExpected(change.expect, words) }]
    }),
    pageElements: current.pageElements.flatMap((element) => {
      const change = own(elements, element.id)
      return change?.removed === true ? [] : [{ ...element, purpose: need(change?.purpose, element.purpose, 'A page element') }]
    }),
    // The server part cannot be edited by hand, only by asking the analyst
    server: current.server
  }, Boolean(current.server))
}

function readExpected(value: unknown, rule: string): unknown {
  try {
    return JSON.parse(String(value))
  } catch {
    throw new Error(`The expected result for “${rule}” cannot be read. Use a number, true, false, null, or text in "double quotes"`)
  }
}

// Which parts are different, so the page can mark them
export function changedParts(before: Blueprint, after: Blueprint): string[] {
  const changed: string[] = []
  if (before.title !== after.title) changed.push('title')
  if (before.summary !== after.summary) changed.push('summary')
  const compare = <T>(kind: string, old: T[], now: T[], key: (item: T) => string) => {
    for (const item of now) if (!isDeepStrictEqual(old.find((other) => key(other) === key(item)), item)) changed.push(`${kind}:${key(item)}`)
    if (old.some((item) => !now.some((other) => key(other) === key(item)))) changed.push(`${kind}:removed`)
  }
  compare('function', before.functions, after.functions, (fn) => fn.name)
  compare('action', before.server?.actions ?? [], after.server?.actions ?? [], (action) => action.name)
  compare('rule', [...before.rules, ...(before.server?.rules ?? [])], [...after.rules, ...(after.server?.rules ?? [])], (rule) => rule.id)
  compare('element', before.pageElements, after.pageElements, (element) => element.id)
  return changed
}
