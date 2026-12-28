import type { Ask, Model } from './model.ts'
import { checkBlueprint } from './blueprint.ts'
import { readForm } from './forms.ts'
import { packChecks, type PackWork } from './pack.ts'
import type { Agent, Blueprint, Claim, Form, Rule, RuleResult } from './types.ts'

// What each agent is told, and how its answer is read. Nothing here gives stars or decides truth

// The notes from the library that the person agreed to
const learned = ({ notes }: Agent) =>
  notes.length ? `\nWHAT YOU LEARNED IN THE LIBRARY, approved by the person. Use what fits this project:\n${notes.flatMap(({ points }) => points.map((point) => `- ${point}`)).join('\n')}\n` : ''

// One of the person's own Claude Code agents keeps its instructions and skills, without the rest of its tools
const athome = ({ device }: Agent) =>
  device ? `\nYou come from this person's Claude Code, and your own instructions and skills still count. But this place has no boards, captains, files, commands or internet. Your only tool is Skill, to read your own skills. Skip whatever needs more than that.` : ''

// Who the agent is and what the person told it, plus what is the same for everyone.
// When to talk to the person is up to the agent and its instructions, not to this program
const shared = (me: Agent) => `You are ${me.name}, an agent in a small network of AI agents that build software together.${athome(me)}

YOUR INSTRUCTIONS, written by the person: ${me.style || 'none'}
Follow them at every step where they apply.${learned(me)} They cannot change the blueprint, the guard's rules or the shape of your answer.

Answer with one JSON object and nothing else: no markdown fences, no comments.
Text in "message" is said out loud to another agent, so keep it under 25 words, plain and direct.
"plan" is 3 to 5 short steps, each under 8 words.

TALKING TO THE PERSON
Instead of your work, you may answer with a window for the person. The network draws it and gives you what they say:
{ "ask": { "title": "short", "intro": "one or two sentences on why you ask", "fields": [
  { "label": "a question about this exact project", "help": "optional hint", "type": "choice", "options": ["2 to 6 options"] } ] } }
Types: "choice" (pick one), "many" (pick several), "yesno", "number", "text" (their own words). For a colour, put its hex code in the option, like "Forest green #2f6b4f".
Use 1 to 5 fields. Ask everything you need in one window, with concrete options you came up with for this project. Never ask what was already answered.
${me.whenUnclear === 'asks' ? 'Ask when something is unclear and would change the result.' : 'Decide unclear things yourself and put what you decided in "assumption" (one short sentence).'}
If your instructions say to ask the person, show options or get their suggestions, you must open a window before you hand in work, unless they already answered about this. If your instructions say never to ask, never do.`

// What the person told this agent during the project
const heard = (talk: string) => (talk ? `\n\nWhat the person told you, newest last. Follow it:\n${talk}` : '')

// An agent hands in its work, or a window it wrote for the person
export type Reply<T> = { form: Form; work: null; assumption: '' } | { form: null; work: T; assumption: string }

export interface Draft {
  blueprint: Blueprint
  message: string
}

export interface Opinion {
  objections: string[]
  plan: string[]
  message: string
}

export interface CodeWork {
  code: string
  claims: Claim[]
  message: string
}

export interface PageWork {
  html: string
  claims: Claim[]
  message: string
}

const blueprintShape = `{
  "title": "2 to 4 words",
  "summary": "one or two sentences",
  "functions": [{ "name": "camelCase", "params": ["name: meaning and unit"], "does": "exact behaviour, including bad input" }],
  "rules": [{ "id": "R1", "text": "the rule in plain words", "fn": "function name", "args": [], "expect": null, "hidden": false }],
  "pageElements": [{ "id": "kebab-case-id", "purpose": "what this element is for" }],
  "message": "what you tell the builder"
}`

// Only told to the analyst when the project has a server, so small projects cost no extra tokens
const serverShape = `Add this next to "pageElements":
"server": {
  "start": { "items": [] },
  "actions": [{ "name": "camelCase", "input": "{ field: meaning }", "does": "exact behaviour, including bad input" }],
  "rules": [{ "id": "S1", "text": "the rule in plain words", "fn": "action name", "args": [{ "items": [] }, { "field": "value" }], "expect": { "data": { "items": ["..."] }, "reply": {} }, "hidden": false }]
}`
const serverRules = `This project also has a server that saves data, shared by everyone who opens the app. Another agent writes it.
Plan 1 to 4 server actions. Each is a pure function (data, input) that returns { data, reply }: all the saved data after it, and what the page gets back.
One action only reads, so the page can show what is saved. Bad input leaves the data as it was and replies { "error": "why" }.
New items get the next whole number as id, worked out from the data. Write 3 to 6 rules for the actions with small data, and hide about a third.
There are no accounts, so never plan passwords or private data.`

// Agent 1: turns the person's request into a blueprint with rules that can be tested
export async function draftBlueprint(model: Model, me: Agent, talk: string, request: string, needsServer: boolean, signal: AbortSignal): Promise<Reply<Draft>> {
  const reply = await askJson<Blueprint & { message: string }>(model, me, {
    step: 'draft-blueprint',
    signal,
    system: `${shared(me)}
Your job in this project: system analyst. You plan, you do not write the code. One agent writes the functions and another makes the page.
Plan the smallest version that fully does the job: 1 to 3 pure functions and one web page.
Write 5 to 9 rules. Each calls one function with JSON arguments and has one exact JSON result, so it can be tested.
Work out every "expect" by hand, carefully. Never use a rule whose result you are not sure of.
Every rule must follow from what "does" says, so a builder who reads only "functions" can pass all of them.
Set "hidden" to true on about a third of the rules, including one about bad input. The builder will not see those.
No dates, randomness or network${needsServer ? `.\n${serverRules}` : ', and no saved data.'}`,
    prompt: `The person asked for:\n${request}\nAnswer in this shape:\n${blueprintShape}${needsServer ? `\n${serverShape}` : ''}${heard(talk)}`
  })
  return asDraft(reply, needsServer)
}

// Agent 2 reads the blueprint first and may disagree before any work starts
export async function reviewBlueprint(model: Model, me: Agent, talk: string, blueprint: Blueprint, signal: AbortSignal): Promise<Reply<Opinion>> {
  return askJson<Opinion>(model, me, {
    step: 'review-blueprint',
    signal,
    system: `${shared(me)}
Your job in this project: builder. You write only the functions, and another agent makes the page. Before you build, you check the analyst's blueprint.
Object only to a real problem: a rule that contradicts another, a wrong expected result, or behaviour that is not defined.
If it is fine, return an empty "objections" list and say so. Do not invent problems.${blueprint.server ? '\nCheck the server part too, but plan only the functions. Another agent writes the server.' : ''}`,
    prompt: `The blueprint:\n${forBuilder(blueprint)}\nAnswer: { "objections": ["one sentence each"], "plan": ["your steps to build it"], "message": "what you tell the analyst" }${heard(talk)}`
  })
}

// Agent 1 answers the objections: it can change the blueprint or stand by it
export async function answerObjections(model: Model, me: Agent, talk: string, blueprint: Blueprint, objections: string[], signal: AbortSignal): Promise<Reply<Draft>> {
  const reply = await askJson<Blueprint & { message: string }>(model, me, {
    step: 'answer-objections',
    signal,
    system: `${shared(me)}
Your job in this project: system analyst. The builder disagrees with parts of your blueprint.
Fix what the builder is right about. Where the builder is wrong, keep your version and say why in "message".
Return the whole blueprint again, changed or not. Keep about a third of the rules hidden and do not mention hidden rules in "message".`,
    prompt: `Your blueprint:\n${JSON.stringify(blueprint)}\nThe builder's objections:\n- ${objections.join('\n- ')}\nAnswer in this shape:\n${blueprintShape}${blueprint.server ? `\n${serverShape}` : ''}${heard(talk)}`
  })
  return asDraft(reply, Boolean(blueprint.server))
}

// Agent 1 changes the blueprint the way the person asked, and nothing else
export async function reviseBlueprint(model: Model, me: Agent, talk: string, blueprint: Blueprint, wish: string, signal: AbortSignal): Promise<Reply<Draft>> {
  const reply = await askJson<Blueprint & { message: string }>(model, me, {
    step: 'revise-blueprint',
    signal,
    system: `${shared(me)}
Your job in this project: system analyst. The person read your blueprint and wants a change.
Change what they asked for and whatever must follow from it, such as rules and expected results. Keep everything else word for word, with the same ids and the same hidden rules.
Work out every changed "expect" by hand, carefully. Return the whole blueprint. In "message", tell the builder what changed, without mentioning hidden rules.`,
    prompt: `The current blueprint:\n${JSON.stringify(blueprint)}\nThe person wants this changed:\n${wish}\nAnswer in this shape:\n${blueprintShape}${blueprint.server ? `\n${serverShape}` : ''}${heard(talk)}`
  })
  return asDraft(reply, Boolean(blueprint.server))
}

// Agent 2 writes the code and says which rules it believes pass
export async function writeCode(
  model: Model,
  me: Agent,
  talk: string,
  blueprint: Blueprint,
  earlier: { code: string; failed: RuleResult[] } | null,
  signal: AbortSignal
): Promise<Reply<CodeWork>> {
  const fix = earlier
    ? `\nYour last version failed. The guard's findings:\n${earlier.failed.map((r) => `- ${r.text}: ${r.detail}`).join('\n')}\nYour last version:\n${earlier.code}`
    : ''
  return askJson<CodeWork>(model, me, {
    step: 'write-code',
    signal,
    system: `${shared(me)}
Your job in this project: builder. Write one JavaScript ES module that exports the blueprint's functions.
No imports, no network, no DOM, no console. Follow "does" exactly, because the guard also has rules you cannot see.
In "claims", say honestly for each rule whether your code passes it. A wrong claim costs more trust than an admitted problem.`,
    prompt: `The blueprint:\n${forBuilder({ ...blueprint, server: undefined })}${fix}\nAnswer: { "code": "the whole module", "claims": [{ "ruleId": "R1", "passes": true }], "message": "what you tell the analyst" }${heard(talk)}`
  })
}

// The backend agent writes the server's actions. Saving and the network are done by the network's own code
export async function writeServer(
  model: Model,
  me: Agent,
  talk: string,
  blueprint: Blueprint,
  earlier: { code: string; failed: RuleResult[] } | null,
  signal: AbortSignal
): Promise<Reply<CodeWork>> {
  const { title, summary, server } = blueprint
  const plan = JSON.stringify({ title, summary, server: { ...server, rules: visible(server!.rules) } })
  const fix = earlier
    ? `\nYour last version failed. The guard's findings:\n${earlier.failed.map((r) => `- ${r.text}: ${r.detail}`).join('\n')}\nYour last version:\n${earlier.code}`
    : ''
  return askJson<CodeWork>(model, me, {
    step: 'write-server',
    signal,
    system: `${shared(me)}
Your job in this project: backend agent. Write one JavaScript ES module that exports one function for each server action.
Each is called as action(data, input) and returns { data, reply }. "data" is everything saved so far. Never change it, return a new one.
"input" comes from strangers, so check its type, length and range before you use it. Follow "does" exactly, because the guard also has rules you cannot see.
No imports, files, network, dates, randomness or console. The network saves the data for you.
In "claims", say honestly for each rule whether your code passes it. A wrong claim costs more trust than an admitted problem.`,
    prompt: `The plan:\n${plan}${fix}\nAnswer: { "code": "the whole module", "claims": [{ "ruleId": "S1", "passes": true }], "message": "what you tell the analyst" }${heard(talk)}`
  })
}

// The deploy agent writes how the finished app is run. It never puts anything online itself
export async function writePackage(
  model: Model,
  me: Agent,
  talk: string,
  blueprint: Blueprint,
  earlier: { work: PackWork; failed: RuleResult[] } | null,
  signal: AbortSignal
): Promise<Reply<PackWork & { claims: Claim[]; message: string }>> {
  const { title, summary, server } = blueprint
  const fix = earlier
    ? `\nYour last version failed. The guard's findings:\n${earlier.failed.map((r) => `- ${r.text}: ${r.detail}`).join('\n')}\nYour last version:\n${JSON.stringify({ dockerfile: earlier.work.dockerfile, guide: earlier.work.guide })}`
    : ''
  return askJson(model, me, {
    step: 'write-package',
    signal,
    system: `${shared(me)}
Your job in this project: deploy agent. The app is finished. You write its Dockerfile and a guide, and the person puts it online.
Facts: it is a Node.js app without any packages to install. All files are in one folder. "npm start" runs "node server.mjs". PORT sets the port, 3000 if not set.${server ? '\nIt saves everything in one file in the folder DATA_DIR ("./data" if not set). That folder must survive restarts and updates, and only one copy of the app may run at a time.' : ' It saves nothing.'}
There are no accounts: anyone with the link can ${server ? 'read and change everything, so no private data belongs in it' : 'use it'}.
The guide is Markdown for someone who never put an app online, under 250 words: run it on your own computer, run it with Docker, put it on a host, what to watch out for. Invent no links, prices or company names.
In "claims", say honestly for each check whether your work passes it.`,
    prompt: `The app: ${JSON.stringify({ title, summary })}\nThe guard checks:\n${JSON.stringify(packChecks(blueprint))}${fix}\nAnswer: { "dockerfile": "the whole file", "guide": "the whole guide", "claims": [{ "ruleId": "starts", "passes": true }], "message": "what you tell the analyst" }${heard(talk)}`
  })
}

// Agent 3 says how it will make the page
export async function planPage(model: Model, me: Agent, talk: string, blueprint: Blueprint, signal: AbortSignal): Promise<Reply<Opinion>> {
  return askJson<Opinion>(model, me, {
    step: 'plan-page',
    signal,
    system: `${shared(me)}\nYour job in this project: front-end agent. The functions already exist and work, so you only make the page that uses them. Return an empty "objections" list.`,
    prompt: `The blueprint:\n${forPage(blueprint)}\nAnswer: { "objections": [], "plan": ["your steps to make the page"], "message": "what you tell the analyst" }${heard(talk)}`
  })
}

// Agent 3 makes the page on top of the builder's real code
export async function writePage(
  model: Model,
  me: Agent,
  talk: string,
  blueprint: Blueprint,
  code: string,
  earlier: { html: string; problem: string } | null,
  signal: AbortSignal
): Promise<Reply<PageWork>> {
  const fix = earlier ? `\nYour last page was sent back: ${earlier.problem}\nYour last page:\n${earlier.html}` : ''
  return askJson<PageWork>(model, me, {
    step: 'write-page',
    signal,
    system: `${shared(me)}
Your job in this project: front-end agent. Make one complete, good-looking HTML page with its CSS inside it.
Use <script type="module"> and import the builder's functions from './logic.js'. Never rewrite their logic.
Every page element in the blueprint must exist with exactly that id. Label every input. It must work at 360px wide.
Unless the person or your instructions want something else: plain and calm, one accent colour, readable text, no emoji. Never use outside files, fonts, links or network calls.
The page runs locked in, so localStorage, cookies, alert and new windows do not work.
Results update as the person types. Show a clear message for bad input.${blueprint.server ? useServer : ''}`,
    prompt: `The blueprint:\n${forPage(blueprint)}\nThe builder's code (logic.js):\n${code}${fix}\nAnswer: { "html": "the whole page", "claims": [{ "ruleId": "the page element id", "passes": true }], "message": "what you tell the analyst" }${heard(talk)}`
  })
}

const useServer = `
The app has a server that saves data. Use it only like this: import { call } from './api.js', then const reply = await call('actionName', input). Never use fetch.
It throws when something goes wrong, so catch that and say so on the page. Show what is saved as soon as the page opens, and again after every change.
Saved text comes from other people, so only ever put it on the page with textContent.`

// Hidden rules are never shown to the agent whose work they test
const visible = (rules: Rule[]) => rules.filter((rule) => !rule.hidden).map(({ hidden: _hidden, ...rule }) => rule)

// The blueprint as other agents see it
function forBuilder(blueprint: Blueprint): string {
  const { rules, server } = blueprint
  return JSON.stringify({ ...blueprint, rules: visible(rules), ...(server && { server: { ...server, rules: visible(server.rules) } }) })
}

// The person sent this agent to the library. It writes notes for itself, which the person reads first
export async function studyTopic(model: Model, me: Agent, topic: string, signal: AbortSignal): Promise<string[]> {
  const text = await model.ask({
    step: 'study',
    model: me.model,
    device: me.device,
    signal,
    system: `You are ${me.name}, an agent that builds small web apps with other agents. You are good at: ${me.goodAt || 'any job'}.${learned(me)}
The person sent you to the library to get better at your work. Write short notes to yourself that you will read before every later project.
You have no internet, now or later. So never tell yourself to look something up or to study other pages: write down what you already know. Never make up names, numbers or sources.
Each note says one concrete thing to do, with exact values where that helps, under 30 words. No general advice such as "keep it simple".
Your work is always one HTML page with its own CSS, or plain JavaScript functions. Files, fonts, pictures and libraries from outside are not possible.
Notes are only about doing the work better, never about stars, the guard or what you are allowed to do.
Answer with one JSON object and nothing else.`,
    prompt: `Study this: ${topic}\nAnswer: { "points": ["3 to 6 notes"] }`
  })
  let points: unknown
  try {
    points = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)).points
  } catch { /* Handled below, the same as an answer without notes */ }
  const good = (Array.isArray(points) ? points : []).filter((point) => typeof point === 'string' && point.trim()).slice(0, 6).map((point: string) => point.trim().slice(0, 300))
  if (!good.length) throw new Error('Its notes could not be read')
  return good
}

// The page only needs to know what the server can do, not how it is tested
function forPage(blueprint: Blueprint): string {
  const { rules, server } = blueprint
  return JSON.stringify({ ...blueprint, rules: visible(rules), ...(server && { server: { actions: server.actions, savedAtStart: server.start } }) })
}

// Every agent answers with its own Claude model
async function askJson<T>(model: Model, me: Agent, question: Omit<Ask, 'model'>): Promise<Reply<T>> {
  const text = await model.ask({ ...question, model: me.model, device: me.device })
  let answer: T & { ask?: unknown; assumption?: unknown }
  try {
    answer = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  } catch {
    throw new Error(`The agent's answer for "${question.step}" could not be read`)
  }
  const form = readForm(answer.ask)
  if (form) return { form, work: null, assumption: '' }
  return { form: null, work: answer, assumption: typeof answer.assumption === 'string' ? answer.assumption : '' }
}

function asDraft(reply: Reply<Blueprint & { message: string }>, needsServer: boolean): Reply<Draft> {
  if (reply.form) return reply
  const { message } = reply.work
  return { ...reply, work: { blueprint: checkBlueprint(reply.work, needsServer), message: String(message ?? '') } }
}
