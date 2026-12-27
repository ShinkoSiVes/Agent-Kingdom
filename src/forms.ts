import type { Field, FieldType, Form } from './types.ts'

const types: FieldType[] = ['choice', 'many', 'yesno', 'number', 'text']

// An agent wrote this window, so only plain text of a sensible length gets through.
// The page draws it from this list of fields and never runs anything the agent sent
export function readForm(raw: unknown): Form | null {
  if (!raw || typeof raw !== 'object') return null
  const { title, intro, fields } = raw as Record<string, unknown>
  if (!Array.isArray(fields)) return null
  const clean = fields.slice(0, 6).flatMap((field, i) => readField(field, `f${i + 1}`) ?? [])
  if (!clean.length) return null
  return { title: short(title, 80) || 'A question for you', intro: short(intro, 400), fields: clean }
}

function readField(raw: unknown, id: string): Field | null {
  if (!raw || typeof raw !== 'object') return null
  const { label, help, type, options } = raw as Record<string, unknown>
  if (!short(label, 160)) return null
  const choices = Array.isArray(options) ? options.map((option) => short(option, 90)).filter(Boolean).slice(0, 8) : []
  let kind = types.includes(type as FieldType) ? (type as FieldType) : 'text'
  if ((kind === 'choice' || kind === 'many') && choices.length < 2) kind = 'text'
  return { id, label: short(label, 160), help: short(help, 200), type: kind, options: kind === 'choice' || kind === 'many' ? choices : [] }
}

function short(value: unknown, longest: number): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, longest) : ''
}

// Keeps the answers that belong to a field of the window, next to the question they answer
export function readAnswers(fields: Field[], raw: unknown): { question: string; answer: string }[] {
  const given = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return fields.flatMap(({ id, label }) => {
    const answer = Object.hasOwn(given, id) ? short(given[id], 500) : ''
    return answer ? [{ question: label, answer }] : []
  })
}
