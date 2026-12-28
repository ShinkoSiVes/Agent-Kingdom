import { applyEvent, clockTime, describe, state, jobNames } from './state.js'
import { lookOf, lookOptions, outfitOf } from './looks.js'
import { showHouse, showPortrait } from './portrait.js'
import { claudeModels, modelName, usualModel } from './claude-models.js'
import { openMenu, setUpMenu, summary, updateMenu } from './menu.js'
import { focus, greeting, onPicked, showEvent, showScrolls, wholeKingdom } from './world.js'

const $ = (selector) => document.querySelector(selector)
const dialog = $('#dialog')
const statusNames = { free: 'Free', working: 'Working', studying: 'At the library', stopped: 'Stopped', dungeon: 'In the dungeon', exiled: 'Removed' }
let replaying = false
let demoRequest = ''
let wide = false

// Builds an element. Text always goes in as text, because agents write a lot of it
function h(tag, props = {}, ...children) {
  const element = Object.assign(document.createElement(tag), props)
  element.append(...tidy(children))
  return element
}

// Flattens lists and drops the parts a condition left out
const tidy = (children) => children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false)

async function send(action, body = {}) {
  const response = await fetch(`/api/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const answer = await response.json()
  if (!response.ok) throw new Error(answer.error)
  return answer.result
}

function notice(text) {
  $('#notice').textContent = text
}

// For buttons where the only thing that can go wrong is worth one line
const press = (action, body) => () => send(action, body).then(() => notice(''), (error) => notice(error.message))

// ---------- The check before work starts ----------

const jobWords = { plan: 'Planning', code: 'Coding', 'front-end': 'Front end and pages', backend: 'Backend and saved data', deploy: 'Deployment' }
let checking = false

// Asks whether the agents can build this. If all is well the work starts at once, otherwise you decide
async function begin() {
  const request = $('#request').value
  if (checking) return
  checking = true
  notice('Checking if your agents can build this')
  drawPage()
  try {
    const check = await send('check', { request })
    notice('')
    if (!check || check.verdict === 'ready') await send('project', { request, needs: extraJobs(check) })
    else openCheck(check, request)
  } catch (error) { notice(error.message) }
  checking = false
  drawPage()
}

// Jobs on top of the usual three
const extraJobs = (check) => (check?.jobs ?? []).map(({ job }) => job).filter((job) => ['backend', 'deploy'].includes(job))

function openCheck({ verdict, why, jobs, missing, tooFew, notPossible, smaller }, request) {
  const titles = { hire: 'You need another agent', limit: 'Part of this cannot be built here', vague: 'Say a bit more first' }
  const start = (wanted) => () => {
    $('#request').value = wanted
    dialog.close()
    press('project', { request: wanted, needs: extraJobs({ jobs }) })()
  }
  open(
    h('h2', {}, titles[verdict]),
    why && h('p', {}, why),
    notPossible.length > 0 && [h('h3', {}, 'Not possible here'), h('ul', {}, notPossible.map((part) => h('li', {}, part)))],
    verdict !== 'vague' && [h('h3', {}, 'What it takes'), h('ul', {}, jobs.map(({ job, agentId, why }) =>
      h('li', {}, h('b', {}, jobWords[job]), `: ${agentId ? state.agents.get(agentId).name : 'nobody is good at this yet'}${why ? `. ${why}` : ''}`)))],
    tooFew > 0 && h('p', {}, `Every job takes its own agent, so you need ${tooFew} more.`),
    verdict === 'limit' && smaller && smaller !== request && [h('h3', {}, 'What they can build'), h('p', {}, smaller)],
    h('div', { className: 'row' },
      verdict === 'limit' && !tooFew && smaller && smaller !== request && h('button', { type: 'button', className: 'main', onclick: start(smaller) }, 'Build this version'),
      (missing.length > 0 || tooFew > 0) && h('button', { type: 'button', className: verdict === 'hire' ? 'main' : '', onclick: () => openManager(null, '', jobWords[missing[0]] ?? '') }, 'Add an agent'),
      !tooFew && h('button', { type: 'button', onclick: start(request) }, 'Start anyway'),
      closeButton('Change my request'))
  )
}

// ---------- Agent cards ----------

const staff = {
  guard: {
    name: 'Guard', short: 'Checks all work and gives stars', text: 'It checks every signature, tests all work, and is the only one that gives or takes stars. That part is code and not an AI, so nobody can talk it into anything. You can also tell it what to watch for.',
    orders: () => state.orders.guard, open: openGuardOrders
  },
  demolisher: {
    name: 'Demolisher', short: 'Tears down when you say so', text: 'It only comes when you send it: open a building and choose “Tear it down”.',
    orders: () => [state.orders.demolisher.keepCopy ? 'Keep a copy first' : 'Delete everything', state.orders.demolisher.waitMinutes ? `Wait ${waitNames[state.orders.demolisher.waitMinutes]} first` : 'Start at once'], open: openDemolisherOrders
  }
}
const waitNames = { 0: 'not at all', 1: '1 minute', 10: '10 minutes', 60: '1 hour', 1440: '1 day' }
const openCards = new Set()
const openIds = new Set()
const isWaiting = (agent) => /^(Waiting|Standing)/.test(agent.doing)

function drawAgents() {
  const shown = [...state.agents.values()].filter((agent) => agent.status !== 'exiled' && (!agent.bad || agent.status === 'dungeon' || agent.skills.length && agent.status === 'free'))
  // Whoever is busy comes first, then those standing by, then the rest
  const rank = (agent) => (agent.doing && !isWaiting(agent) ? 0 : agent.doing ? 1 : 2) + (agent.bad ? 3 : 0)
  shown.sort((a, b) => rank(a) - rank(b))
  // Only the newest prisoners, or old attacks would push everyone else off the panel
  const prisoners = shown.filter((agent) => agent.bad).slice(-3)
  $('#agents').replaceChildren(...shown.filter((agent) => !agent.bad || prisoners.includes(agent)).map(drawCard), ...Object.keys(staff).map(drawStaff),
    // In the recorded run nothing can change, so this leads to the menu where you connect Claude
    h('button', { type: 'button', className: 'add', onclick: () => (replaying ? openMenu() : openManager()) }, replaying ? '+ Connect Claude to add agents' : '+ Add an agent'))
}

// The guard and the demolisher are plain code, not AI agents: no stars, no model, and nobody can hire them
function drawStaff(id) {
  const { name, short, text, orders, open: giveOrders } = staff[id]
  const face = h('span', { className: 'face' })
  face.style.background = outfitOf({ id })
  const card = h('details', { className: 'card', open: openCards.has(id) },
    h('summary', { onclick: () => (openCards.has(id) ? openCards.delete(id) : openCards.add(id)) }, face, h('span', {}, h('strong', {}, name), h('small', {}, short)), h('span', { className: 'pill' }, 'Not an AI')),
    h('div', { className: 'card-body' }, h('p', {}, text),
      orders().length > 0 && h('div', {}, h('small', {}, 'Your orders'), h('ul', { className: 'plan' }, orders().map((order) => h('li', {}, order)))),
      h('div', { className: 'row' }, h('button', { type: 'button', onclick: () => giveOrders() }, 'Give orders'))))
  card.dataset.id = id
  return card
}

// What the guard should watch for besides its own checks, in your own words
function openGuardOrders() {
  const problem = h('p', { className: 'error' })
  const list = h('textarea', { rows: 5, readOnly: replaying, placeholder: 'One order per line, for example:\nNever ask people for their real name\nEvery page needs a button that clears everything' }, state.orders.guard.join('\n'))
  open(
    h('h2', {}, 'Orders for the guard'),
    h('p', {}, 'The guard always checks signatures, tests the code and watches for lies. Here you add what else it must not let through.'),
    h('form', {
      onsubmit: async (event) => {
        event.preventDefault()
        try {
          await send('guard-orders', { orders: list.value.split('\n').map((line) => line.trim()).filter(Boolean) })
          dialog.close()
        } catch (error) { problem.textContent = error.message }
      }
    },
      h('label', {}, 'Also watch for (at most 5, one per line)', list),
      h('p', { className: 'note' }, 'Code cannot understand your sentences, so Claude reads each finished part against them. It can only send work back. It can never give a star, so an agent gains nothing by fooling it.'),
      replaying && h('p', { className: 'note' }, 'This is a recorded run, so orders are locked. Connect Claude to use them.'),
      problem,
      h('div', { className: 'row' }, !replaying && h('button', { type: 'submit', className: 'main' }, 'Give these orders'), closeButton()))
  )
}

// How the demolisher does its work, and the copies it kept
function openDemolisherOrders() {
  const { keepCopy, waitMinutes } = state.orders.demolisher
  const problem = h('p', { className: 'error' })
  const copy = h('input', { type: 'checkbox', checked: keepCopy })
  const pause = h('select', {}, Object.entries(waitNames).map(([minutes, name]) => h('option', { value: minutes, selected: Number(minutes) === waitMinutes }, minutes === '0' ? 'Start at once' : `Wait ${name}, so I can change my mind`)))
  const act = (action, project, ready) => async () => {
    try {
      await send(action, { projectId: project.id })
      await arrived(() => ready(state.projects.get(project.id)))
      openDemolisherOrders()
    } catch (error) { problem.textContent = error.message }
  }
  const copies = [...state.projects.values()].filter(({ status, kept }) => status === 'demolished' && kept)
  open(
    h('h2', {}, 'Orders for the demolisher'),
    h('form', {
      onsubmit: async (event) => {
        event.preventDefault()
        try {
          await send('demolisher-orders', { keepCopy: copy.checked, waitMinutes: Number(pause.value) })
          dialog.close()
        } catch (error) { problem.textContent = error.message }
      }
    },
      h('label', { className: 'remove' }, copy, 'Keep a copy before tearing down, so I can bring it back'),
      h('label', {}, 'When I send it', pause),
      copies.length > 0 && [h('h3', {}, 'Kept copies'), copies.map((project) => h('div', { className: 'part' }, h('b', {}, project.title), h('div', { className: 'row' },
        h('button', { type: 'button', onclick: act('bring-back', project, ({ status }) => status === 'done') }, 'Bring it back'),
        h('button', { type: 'button', className: 'danger', onclick: act('delete-copy', project, ({ kept }) => !kept) }, 'Delete the copy for good'))))],
      problem,
      h('div', { className: 'row' }, h('button', { type: 'submit', className: 'main' }, 'Give these orders'), closeButton()))
  )
}

function drawCard(agent) {
  // Only an agent that is busy right now, or needs you, opens its card by itself
  const busy = Boolean(agent.doing) && (!isWaiting(agent) || Boolean(scrollOf(agent)))
  const card = h('details', { className: `card${busy ? ' working' : ''}${agent.bad ? ' bad' : ''}`, open: busy || openCards.has(agent.id) })
  card.dataset.id = agent.id
  const face = h('span', { className: 'face' })
  face.style.background = outfitOf(agent)
  card.append(
    h('summary', { onclick: () => (openCards.has(agent.id) ? openCards.delete(agent.id) : openCards.add(agent.id)) },
      face,
      h('span', {}, h('strong', {}, agent.name), h('small', {}, agent.doing && !busy ? agent.doing : `${agent.job ? jobNames[agent.job] : agent.goodAt || 'Any job'} · ${statusNames[agent.status]}`)),
      h('span', { className: 'stars', title: 'Trust. Only the guard gives or takes stars, for work it tested or a plan you approved' }, `★ ${agent.stars}`)
    ),
    h('div', { className: 'card-body' },
      agent.doing && h('div', { className: 'now' }, h('b', {}, agent.doing), h('small', {}, agent.doingWhy)),
      agent.plan?.length > 0 && h('div', {}, h('small', {}, 'Its plan'), h('ol', { className: 'plan' }, agent.plan.map((step) => h('li', {}, step)))),
      h('details', { className: 'id-card', open: !busy || openIds.has(agent.id) },
        h('summary', { onclick: () => (openIds.has(agent.id) ? openIds.delete(agent.id) : openIds.add(agent.id)) }, 'ID card'),
        h('dl', {},
        h('dt', {}, 'Owner'), h('dd', {}, agent.owner),
        !agent.bad && [h('dt', {}, 'Runs on'), h('dd', {}, modelName(agent.model))],
        h('dt', {}, 'Good at'), h('dd', {}, agent.goodAt || 'Nothing special, takes any job'),
        h('dt', {}, 'Allowed to'), h('dd', {}, agent.allowedTo.join(', ') || 'Nothing until it gets a job'),
        agent.device && [h('dt', {}, 'Comes from'), h('dd', {}, 'Your Claude Code agents')],
        agent.style && [h('dt', {}, 'Told to'), h('dd', {}, agent.style)],
        !agent.bad && [h('dt', {}, 'If unclear'), h('dd', {}, agent.whenUnclear === 'asks' ? 'Asks you first' : 'Decides by itself')],
        agent.notes.length > 0 && [h('dt', {}, 'Studied'), h('dd', {}, agent.notes.map(({ topic }) => topic).join(' / '))],
        agent.starsWhy && [h('dt', {}, 'Last stars'), h('dd', {}, agent.starsWhy)]
        )),
      h('div', { className: 'row' },
        scrollOf(agent) && h('button', { type: 'button', className: 'main', onclick: () => openScroll(scrollOf(agent).id) }, `Answer ${agent.name}`),
        agent.status === 'stopped' && h('button', { type: 'button', onclick: press('resume', { agentId: agent.id }) }, 'Let it carry on'),
        ['free', 'working', 'studying'].includes(agent.status) && h('button', { type: 'button', className: 'danger', onclick: press('stop', { agentId: agent.id }) }, 'Stop'),
        agent.bad
          ? h('button', { type: 'button', onclick: () => confirmRemove(agent) }, 'Remove')
          : h('button', { type: 'button', onclick: () => openManager(agent.id) }, replaying ? 'View' : 'Edit')
      )
    )
  )
  return card
}

const scrollOf = (agent) => [...state.scrolls.values()].find((scroll) => scroll.agentId === agent.id)

// ---------- Manage agents: add, edit and remove in one place ----------

const examples = [
  'Ask me for my changes and suggestions before you start.',
  'Show me three options and let me pick.',
  'Never ask me. Decide and tell me what you chose.',
  'Keep everything as small and simple as possible.'
]

// Pass an agent's ID to edit it, or nothing to add a new one
// `ready` is an agent from this computer that fills in the form for you
function openManager(id = null, message = '', goodAt = '', ready = null) {
  const agent = state.agents.get(id)
  const team = [...state.agents.values()].filter((other) => !other.bad && other.status !== 'exiled')
  const row = (label, small, selected, face, onclick) => {
    const button = h('button', { type: 'button', className: selected ? 'picked' : '', onclick }, face, h('span', {}, h('b', {}, label), h('small', {}, small)))
    if (selected) button.setAttribute('aria-current', 'true')
    return button
  }
  const faceOf = (other) => {
    const face = h('span', { className: 'face' })
    face.style.background = outfitOf(other)
    return face
  }
  open(
    h('h2', {}, 'Manage agents'),
    h('div', { className: 'manager' },
      h('nav', {},
        team.map((other) => row(other.name, `${modelName(other.model)} · ★ ${other.stars}`, other.id === id, faceOf(other), () => openManager(other.id))),
        !replaying && row('Add an agent', 'It can do any job', !agent, h('span', { className: 'face plus' }, '+'), () => openManager())),
      h('div', {},
        !agent && !replaying && h('div', { className: 'row source' },
          h('button', { type: 'button', className: ready ? '' : 'picked', onclick: () => openManager(null, '', goodAt) }, 'Make a new one'),
          h('button', { type: 'button', className: ready ? 'picked' : '', onclick: () => openDeviceAgents(goodAt) }, 'Use one from this computer')),
        agentForm(agent, message, goodAt, ready)))
  )
}

// The agents you already made for Claude Code. You pick one, check the form, and only then it joins
async function openDeviceAgents(goodAt) {
  const list = h('div', { className: 'found' }, h('p', {}, 'Looking…'))
  open(
    h('h2', {}, 'Agents on this computer'),
    h('p', {}, 'These are the agents you made for Claude Code. Your files are only read, never changed.'),
    list,
    h('p', { className: 'note' }, 'Your real agent does the work here, with its own instructions and skills. It cannot use commands, files or the internet, and it starts with 10 stars like everyone else. This needs your Claude plan, and uses more of it.'),
    h('div', { className: 'row' }, h('button', { type: 'button', onclick: () => openManager(null, '', goodAt) }, 'Make a new one instead'), closeButton())
  )
  try {
    const found = await send('device-agents', {})
    const here = new Set([...state.agents.values()].filter(({ status }) => status !== 'exiled').map(({ name }) => name.toLowerCase()))
    list.replaceChildren(...(found.length ? found.map((ready) =>
      h('button', { type: 'button', disabled: here.has(ready.name.toLowerCase()), onclick: () => openManager(null, '', goodAt, ready) },
        h('b', {}, ready.name), h('small', {}, here.has(ready.name.toLowerCase()) ? 'Already joined' : `${modelName(ready.model)} · ${ready.goodAt || 'No description'}`)))
      : [h('p', {}, 'No agents found. Claude Code keeps them in the folder .claude/agents in your user folder.')]))
  } catch (error) { list.replaceChildren(h('p', { className: 'error' }, error.message)) }
}

function agentForm(agent, message, goodAt, ready) {
  const locked = replaying
  const ownName = agent?.device ?? ready?.name
  const instructions = h('textarea', { name: 'style', maxLength: 600, rows: 5, disabled: locked, value: agent?.style ?? '', placeholder: ownName ? 'Nothing needed. It already has its own instructions' : 'Write it like you would tell a person' })
  const note = h('p', { className: 'saved', textContent: message })
  note.setAttribute('role', 'status')
  const problem = h('p', { className: 'error' })
  const { picture, picks, look, model } = lookPicker(agent, locked, ready?.model)
  const form = h('form', {
    oninput: () => (note.textContent = ''),
    onsubmit: async (event) => {
      event.preventDefault()
      const values = { ...Object.fromEntries(new FormData(form)), look: { ...look }, ...(ready && { device: ready.name }) }
      try {
        const id = agent ? agent.id : await send('recruit', values)
        if (agent) await send('edit', { ...values, agentId: id })
        await arrived(() => state.agents.get(id)?.style === values.style.trim() && state.agents.get(id).name === values.name.trim() && state.agents.get(id).goodAt === values.goodAt.trim() && state.agents.get(id).model === values.model && JSON.stringify(lookOf(state.agents.get(id))) === JSON.stringify(values.look))
        openManager(id, agent ? 'Saved. It follows this from its next step.' : `${values.name} joined with 10 stars.${goodAt ? ' Close this and press Start again.' : ''}`)
      } catch (error) { problem.textContent = error.message }
    }
  },
    locked && h('p', { className: 'note' }, 'This is a recorded run, so you can look but not change anything. With a connected AI you can add, edit and remove agents here.'),
    agent
      ? [
          h('label', {}, 'Name', h('input', { name: 'name', maxLength: agent.device ? 40 : 16, required: true, value: agent.name, disabled: locked, readOnly: Boolean(agent.device) })),
          h('p', {}, `Owned by ${agent.owner}. It can plan, code or make pages, and is only allowed to do the job it gets in a project.`)
        ]
      : [
          h('div', { className: 'pair' },
            h('label', {}, 'Name', h('input', { name: 'name', maxLength: ready ? 40 : 16, required: true, value: ready?.name ?? '', readOnly: Boolean(ready) })),
            h('label', {}, 'Owner', h('input', { name: 'owner', maxLength: 30, required: true, placeholder: 'A made-up name' }))),
          h('p', {}, 'It can plan, code or make pages. The agents pick who does what.')
        ],
    ownName && h('p', { className: 'note' }, 'This is your own Claude Code agent. It runs as itself, with its own instructions and skills, and keeps its real name. It cannot use commands, files or the internet here.'),
    model,
    h('div', { className: 'look' }, picture, picks),
    h('label', {}, 'Good at (if you like)', h('input', { name: 'goodAt', maxLength: 80, disabled: locked, value: agent?.goodAt ?? ready?.goodAt ?? goodAt, placeholder: 'For example: page design. It gets picked for that first' })),
    h('label', {}, ownName ? 'Extra instructions for the kingdom (if you like)' : 'Instructions', instructions),
    !locked && h('div', { className: 'examples' }, h('small', {}, 'Add one of these, or write your own:'), examples.map((example) =>
      h('button', { type: 'button', onclick: () => { instructions.value = `${instructions.value.trim()} ${example}`.trim(); note.textContent = ''; instructions.focus() } }, example))),
    h('label', {}, 'When something is unclear', h('select', { name: 'whenUnclear', disabled: locked },
      h('option', { value: 'decides', selected: agent?.whenUnclear !== 'asks' }, 'It decides and says what it chose'),
      h('option', { value: 'asks', selected: agent?.whenUnclear === 'asks' }, 'It asks me'))),
    problem, note,
    h('div', { className: 'row' },
      !locked && h('button', { type: 'submit', className: 'main' }, agent ? 'Save' : 'Add agent'),
      closeButton(),
      agent && h('button', { type: 'button', onclick: () => openLibrary(agent.id) }, 'Library'),
      agent && !locked && h('button', { type: 'button', className: 'danger end', onclick: () => confirmRemove(agent) }, 'Remove'))
  )
  return form
}

// ---------- Library ----------

// You send an agent here to get better at its work, and you decide which notes it may keep
function openLibrary(id) {
  const team = [...state.agents.values()].filter((agent) => !agent.bad && agent.status !== 'exiled')
  const agent = state.agents.get(id) ?? team.find(({ status }) => status === 'free') ?? team[0]
  if (!agent) return
  const waiting = scrollOf(agent)?.kind === 'library-notes'
  const topic = h('textarea', { rows: 3, maxLength: 300, required: true, placeholder: 'For example: Research for more modern designs when implementing a landing page' })
  const problem = h('p', { className: 'error' })
  const pick = h('select', { onchange: () => openLibrary(pick.value) }, team.map((other) =>
    h('option', { value: other.id, selected: other.id === agent.id }, `${other.name} (${statusNames[other.status].toLowerCase()})`)))
  const remove = (note) => async () => {
    try {
      await send('unlearn', { agentId: agent.id, topic: note.topic })
      await arrived(() => !state.agents.get(agent.id).notes.some((other) => other.topic === note.topic))
      openLibrary(agent.id)
    } catch (error) { problem.textContent = error.message }
  }
  open(
    h('h2', {}, 'Library'),
    h('p', {}, 'Send an agent to study something. You read its notes first, and only what you keep counts. Studying gives no stars and no extra permissions.'),
    h('form', {
      onsubmit: async (event) => {
        event.preventDefault()
        try {
          await send('study', { agentId: agent.id, topic: topic.value })
          dialog.close()
        } catch (error) { problem.textContent = error.message }
      }
    },
      h('label', {}, 'Who', pick),
      !replaying && agent.status === 'free' && [
        h('label', {}, `What should ${agent.name} study?`, topic),
        h('small', {}, 'It writes down what Claude already knows. It does not go online.')
      ],
      replaying && h('p', { className: 'note' }, 'This is a recorded run, so nobody can study here. Connect Claude to send an agent.'),
      !replaying && agent.status !== 'free' && h('p', { className: 'note' }, waiting ? `${agent.name} is back with notes for you to read.` : `${agent.name} can study when it is free.`),
      agent.notes.length > 0 && [h('h3', {}, `What ${agent.name} studied`), agent.notes.map((note) => h('details', { className: 'fold' },
        h('summary', {}, note.topic),
        h('ul', {}, note.points.map((point) => h('li', {}, point))),
        !replaying && h('button', { type: 'button', onclick: remove(note) }, 'Remove these notes')))],
      problem,
      h('div', { className: 'row' },
        !replaying && agent.status === 'free' && h('button', { type: 'submit', className: 'main' }, 'Send to the library'),
        waiting && h('button', { type: 'button', className: 'main', onclick: () => openScroll(scrollOf(agent).id) }, 'Read the notes'),
        closeButton()))
  )
}

// The agent and its house as they will look in the kingdom, with a list for each part
const lookNames = { outfit: 'Outfit', hat: 'Hair or hat', skin: 'Skin', accessory: 'Extra' }
function lookPicker(agent, locked, firstModel = usualModel) {
  const look = { ...lookOf(agent ?? { id: String(Math.random()) }) }
  const picture = h('canvas', {})
  picture.setAttribute('role', 'img')
  picture.setAttribute('aria-label', 'How this agent looks')
  const portrait = showPortrait(picture, look)
  const lists = Object.entries(lookOptions).map(([part, options]) => {
    const list = h('select', { disabled: locked, onchange: () => { look[part] = list.value; portrait.setLook(look); drawHouse() } },
      options.map(({ id, name }) => h('option', { value: id, selected: id === look[part] }, name)))
    return h('label', {}, lookNames[part], list)
  })

  // The house comes with the model, and stars do not depend on either
  const home = h('canvas', {})
  home.setAttribute('role', 'img')
  const hint = h('small', {})
  const list = h('select', { name: 'model', disabled: locked, onchange: () => drawHouse() },
    claudeModels.map(({ id, name }) => h('option', { value: id, selected: id === (agent?.model ?? firstModel) }, name)))
  const small = showHouse(home, list.value, outfitOf({ look }))
  function drawHouse() {
    const { hint: words, house } = claudeModels.find(({ id }) => id === list.value)
    small.setHouse(list.value, outfitOf({ look }))
    home.setAttribute('aria-label', `Its house: ${house}`)
    hint.textContent = `${words}. Lives in ${house}. The model gives no extra stars.`
  }
  drawHouse()
  const model = h('div', { className: 'look' }, home, h('label', {}, 'Claude model', list, hint))
  return { picture, picks: h('div', { className: 'pair' }, lists), look, model }
}

// Waits for the server's event to reach this page, so the screen shows what was really saved
async function arrived(check) {
  for (let i = 0; i < 40 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 50))
}

function confirmRemove(agent) {
  open(
    h('h2', {}, `Remove ${agent.name}?`),
    h('p', {}, `${agent.name} is removed for good. Its key stops working and nobody can use its name again. Everything it did stays in the history.${agent.doing ? ' It is working right now, so the current project may be cancelled.' : ''}`),
    h('div', { className: 'row' },
      h('button', { type: 'button', className: 'danger', onclick: () => { press('exile', { agentId: agent.id })(); dialog.close() } }, `Remove ${agent.name}`),
      h('button', { type: 'button', onclick: () => (agent.bad ? dialog.close() : openManager(agent.id)) }, 'Keep it'))
  )
}

// ---------- History ----------

function addToLog(event) {
  const line = describe(event)
  if (!line) return
  const list = $('#log')
  const time = h('time', { dateTime: event.at, title: new Date(event.at).toLocaleString() }, clock(event.at))
  list.prepend(h('li', { className: line.tone }, time, line.text, h('small', {}, event.why)))
  while (list.children.length > 250) list.lastChild.remove()
  // The newest line is on top, so go back there whenever something happens
  $('#history').scrollTop = 0
}

// Today shows only the time. Older lines also show the day
function clock(at) {
  const date = new Date(at)
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
  return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`
}

// ---------- Dialogs ----------

function open(...content) {
  dialog.replaceChildren(...tidy(content))
  if (!dialog.open) dialog.showModal()
  // Starts at the title. Otherwise the app inside a window takes the keyboard, and Escape stops working
  const title = dialog.querySelector('h2')
  if (title) title.tabIndex = -1
  title?.focus()
  dialog.scrollTop = 0
}

const closeButton = (label = 'Close') => h('button', { type: 'button', onclick: () => dialog.close() }, label)

function appFrame(projectId, page = 'index.html') {
  const frame = h('iframe', { src: `/built/${projectId}/${page}?${Date.now()}`, title: 'The app the agents made' })
  frame.setAttribute('sandbox', 'allow-scripts allow-forms')
  return frame
}

// `changed` lists the parts that differ from the version you saw before
function blueprintDetails({ functions, rules, pageElements, server }, changed = []) {
  const mark = (part) => changed.includes(part) && h('span', { className: 'pill new' }, 'Changed')
  // Long lists stay folded, unless something in them changed since you last looked
  const fold = (title, kinds, ...content) => h('details', { className: 'fold', open: changed.some((part) => kinds.includes(part.split(':')[0])) }, h('summary', {}, title), content)
  const gone = (kind, what) => changed.includes(`${kind}:removed`) && h('p', {}, h('span', { className: 'pill new' }, `${what} removed`))
  return [
    ['title', 'summary'].some((part) => changed.includes(part)) && h('p', {}, h('span', { className: 'pill new' }, 'Title or summary changed')),
    h('h3', {}, 'Rules the guard will test'),
    [...rules, ...(server?.rules ?? [])].some((rule) => rule.hidden) && h('p', { className: 'note' }, 'The builder does not see the hidden ones, so it cannot write code just to pass them.'),
    h('ul', {}, rules.map((rule) => h('li', {}, `${rule.text} `, rule.hidden && h('span', { className: 'pill' }, 'Hidden'), ' ', mark(`rule:${rule.id}`)))),
    gone('rule', 'A rule was'),
    server && [
      h('h3', {}, 'Rules for the server'),
      h('ul', {}, server.rules.map((rule) => h('li', {}, `${rule.text} `, rule.hidden && h('span', { className: 'pill' }, 'Hidden'), ' ', mark(`rule:${rule.id}`)))),
      gone('action', 'A server action was')
    ],
    gone('element', 'A page element was'),
    fold('How the code works', ['function'], h('ul', {}, functions.map((fn) => h('li', {}, h('b', {}, fn.name), `: ${fn.does} `, mark(`function:${fn.name}`))))),
    server && fold('How the server works', ['action'], h('ul', {}, server.actions.map((action) => h('li', {}, h('b', {}, action.name), `: ${action.does} `, mark(`action:${action.name}`))))),
    fold('What the page shows', ['element'], h('ul', {}, pageElements.map((element) => h('li', {}, `${element.purpose} `, mark(`element:${element.id}`)))))
  ]
}

// Two ways to edit: tell the analyst, or change the words and expected results yourself
function openBlueprintEdit(scroll) {
  const { blueprint } = state.projects.get(scroll.projectId)
  const analyst = state.agents.get(scroll.agentId).name
  const area = (value, maxLength, rows = 2) => h('textarea', { value, maxLength, rows })
  const remove = (what) => {
    const input = h('input', { type: 'checkbox' })
    return { input, element: h('label', { className: 'remove' }, input, `Remove this ${what}`) }
  }
  const submit = (problem, body) => async (event) => {
    event.preventDefault()
    try {
      await send('scroll', { id: scroll.id, choice: 'edit', ...body() })
      dialog.close()
    } catch (error) { problem.textContent = error.message }
  }

  const wish = h('textarea', { rows: 2, maxLength: 500, required: true, placeholder: 'For example: also show the tip for each person' })
  const wishProblem = h('p', { className: 'error' })
  const title = h('input', { value: blueprint.title, maxLength: 80 })
  const summary = area(blueprint.summary, 600)
  const functions = blueprint.functions.map((fn) => ({ fn, does: area(fn.does, 3000, 4) }))
  const rules = blueprint.rules.map((rule) => ({ rule, text: area(rule.text, 300, 1), expect: h('input', { value: JSON.stringify(rule.expect), className: 'code' }), gone: remove('rule') }))
  const elements = blueprint.pageElements.map((element) => ({ element, purpose: area(element.purpose, 300, 1), gone: remove('element') }))
  const problem = h('p', { className: 'error' })
  const byId = (items, key, value) => Object.fromEntries(items.map((item) => [key(item), value(item)]))
  const read = () => ({
    edit: {
      title: title.value,
      summary: summary.value,
      functions: byId(functions, ({ fn }) => fn.name, ({ does }) => ({ does: does.value })),
      rules: byId(rules, ({ rule }) => rule.id, ({ text, expect, gone }) => ({ text: text.value, expect: expect.value, removed: gone.input.checked })),
      pageElements: byId(elements, ({ element }) => element.id, ({ purpose, gone }) => ({ purpose: purpose.value, removed: gone.input.checked }))
    }
  })

  open(
    h('h2', {}, `Edit the blueprint: ${blueprint.title}`),
    h('p', {}, 'It comes back to you for approval either way. Nothing is built yet.'),
    h('form', { className: 'result', onsubmit: submit(wishProblem, () => ({ answers: { [scroll.fields[0].id]: wish.value } })) },
      h('label', {}, `Tell ${analyst} what to change`, wish), wishProblem,
      h('div', { className: 'row' }, h('button', { type: 'submit', className: 'main' }, `Ask ${analyst}`))),
    h('form', { className: 'result', onsubmit: submit(problem, read) },
      h('b', {}, 'Or change it yourself'),
      h('label', {}, 'Title', title),
      h('label', {}, 'Summary', summary),
      h('h3', {}, 'What the code does'),
      functions.map(({ fn, does }) => h('label', {}, fn.name, does)),
      h('h3', {}, 'Rules the guard will test'),
      rules.map(({ rule, text, expect, gone }) => h('div', { className: 'part' },
        h('label', {}, 'Rule', text),
        h('label', {}, `${rule.fn}(${rule.args.map((arg) => JSON.stringify(arg)).join(', ')}) must give`, expect),
        gone.element)),
      h('h3', {}, 'What the page shows'),
      elements.map(({ element, purpose, gone }) => h('div', { className: 'part' }, h('label', {}, element.id, purpose), gone.element)),
      blueprint.server && h('p', {}, `To change what the server does, ask ${analyst} above.`),
      problem,
      h('div', { className: 'row' }, h('button', { type: 'submit', className: 'main' }, 'Save my changes'))),
    h('div', { className: 'row' }, h('button', { type: 'button', onclick: () => openScroll(scroll.id) }, 'Back'))
  )
}

// Every scroll goes through here, also the windows agents write themselves. The agent only sends
// a list of questions. This draws them, as plain text and normal inputs
function openScroll(id) {
  const scroll = state.scrolls.get(id)
  if (!scroll) return
  const project = state.projects.get(scroll.projectId)
  const problem = h('p', { className: 'error' })
  const editing = scroll.kind === 'approve-blueprint'
  // The blueprint has its own edit window, and a recording cannot react to anything new
  const views = replaying || editing ? [] : (scroll.fields ?? []).map(drawField)
  const answer = (choice) => async () => {
    const answers = Object.fromEntries(views.map(({ id: field, read }) => [field, read()]).filter(([, value]) => value))
    if (choice === 'send' && !Object.keys(answers).length) return void (problem.textContent = 'Answer at least one, or let the agent decide.')
    try {
      await send('scroll', { id, choice, answers })
      dialog.close()
    } catch (error) { problem.textContent = error.message }
  }
  open(
    scroll.kind === 'agent-window' && h('p', { className: 'from' }, `${state.agents.get(scroll.agentId).name} is asking about ${project.blueprint ? project.title : 'your project'}`),
    h('h2', {}, scroll.title),
    h('p', {}, scroll.question),
    scroll.points && [h('ul', { className: 'result notes' }, scroll.points.map((point) => h('li', {}, point))), h('p', { className: 'note' }, 'If you keep them, it reads them before every later project. You can remove them again in the library.')],
    scroll.objections?.length > 0 && h('div', { className: 'result through' }, h('b', {}, 'The builder disagrees with your edit'), h('ul', {}, scroll.objections.map((objection) => h('li', {}, objection))), h('p', {}, 'You decide. Approve it anyway, or edit it again.')),
    editing && blueprintDetails(project.blueprint, scroll.changed),
    scroll.kind === 'final-look' && appFrame(project.id, 'draft.html'),
    views.map(({ element }) => element),
    problem,
    replaying && ['approve-blueprint', 'final-look'].includes(scroll.kind) && h('p', { className: 'note' }, `This is a recording. With a connected AI you can also ${editing ? 'edit the blueprint' : 'send the page back with changes'} here.`),
    h('div', { className: 'row' }, scroll.choices.filter((choice) => !(replaying && ['redo', 'edit'].includes(choice.value))).map((choice, i) =>
      h('button', { type: 'button', className: i === 0 ? 'main' : '', onclick: choice.value === 'edit' ? () => openBlueprintEdit(scroll) : answer(choice.value) }, choice.label)))
  )
}

// One question as real inputs, plus a way to read the answer back as text
function drawField({ id, label, help, type, options }) {
  const hint = help && h('small', {}, help)
  if (type === 'text' || type === 'number') {
    const input = type === 'text' ? h('textarea', { rows: 2, maxLength: 500 }) : h('input', { type: 'number', step: 'any' })
    return { id, element: h('label', { className: 'field' }, label, hint, input), read: () => input.value.trim() }
  }
  const picks = (type === 'yesno' ? ['Yes', 'No'] : options).map((option) => {
    const input = h('input', { type: type === 'many' ? 'checkbox' : 'radio', name: id, value: option })
    const color = option.match(/#[0-9a-f]{6}\b/i)?.[0]
    const swatch = color && h('span', { className: 'swatch' })
    if (swatch) swatch.style.background = color
    return { input, element: h('label', {}, input, swatch, option) }
  })
  const own = type !== 'yesno' && h('input', { maxLength: 200, placeholder: 'Something else' })
  if (own) own.setAttribute('aria-label', `Something else: ${label}`)
  // Typing your own answer replaces the picked one, unless several are allowed
  if (own && type === 'choice') own.oninput = () => own.value && picks.forEach(({ input }) => (input.checked = false))
  return {
    id,
    element: h('fieldset', { className: 'field' }, h('legend', {}, label), hint, h('div', { className: 'picks' }, picks.map(({ element }) => element)), own),
    read: () => [...picks.filter(({ input }) => input.checked).map(({ input }) => input.value), own ? own.value.trim() : ''].filter(Boolean).join(', ')
  }
}

function openProject(id) {
  const project = state.projects.get(id)
  const partNames = { foundation: 'Foundation (the plan)', walls: 'Walls (the code)', interior: 'Interior (the page)', server: 'Left wing (the server)', package: 'Gatehouse (the packed app)' }
  const checks = ['walls', 'server', 'interior', 'package'].flatMap((part) => state.checks.get(`${id}/${part}`) ?? [])
  open(
    h('h2', {}, project.title),
    h('p', {}, `You asked for: ${project.request}`),
    project.tearDownAt && h('div', { className: 'result through' }, h('b', {}, `The demolisher comes at ${clockTime(project.tearDownAt)}`), h('div', { className: 'row' },
      h('button', { type: 'button', className: 'main', onclick: () => { press('spare', { projectId: id })(); dialog.close() } }, 'Keep the building'),
      h('button', { type: 'button', className: 'danger', onclick: () => { press('demolish-now', { projectId: id })(); dialog.close() } }, 'Tear it down now'))),
    project.status === 'done' && appFrame(id),
    project.status === 'done' && project.parts.package?.state === 'passed' && h('div', { className: 'result' },
      h('b', {}, 'Ready to go online'),
      h('p', {}, 'The guard started the packed app and used it. You put it online yourself, because agents may not post anything. The README inside says how.'),
      h('div', { className: 'row' }, h('a', { className: 'button', href: `/download/${id}`, download: '' }, 'Download the app'))),
    project.status === 'done' && !replaying && changeForm(project),
    h('h3', {}, 'Who built it'),
    h('ul', {}, Object.entries(project.parts).map(([part, { agentId, state: partState }]) =>
      h('li', {}, `${partNames[part]}: ${agentId ? state.agents.get(agentId).name : 'nobody yet'}, ${partState}`))),
    checks.length > 0 && h('details', { className: 'fold', open: checks.some((check) => !check.passed) }, h('summary', {}, `The guard's checks: ${checks.filter((check) => check.passed).length} of ${checks.length} passed`), h('ul', {}, checks.map((check) => h('li', {}, `${check.passed ? 'Passed' : 'Failed'}: ${check.text}`)))),
    h('div', { className: 'row' }, closeButton(), project.status === 'done' && !project.tearDownAt && h('button', { type: 'button', className: 'danger', onclick: () => confirmDemolish(project) }, 'Tear it down'))
  )
}

// Asks for a change to a finished building. The agents find who does it
function changeForm(project) {
  const problem = h('p', { className: 'error' })
  const wish = h('textarea', { rows: 2, maxLength: 400, required: true, placeholder: 'For example: redesign it' })
  return h('form', {
    onsubmit: async (event) => {
      event.preventDefault()
      try {
        await send('change', { projectId: project.id, wish: wish.value })
        dialog.close()
      } catch (error) { problem.textContent = error.message }
    }
  }, h('label', {}, 'Ask for a change to how it looks', wish), problem, h('div', { className: 'row' }, h('button', { type: 'submit', className: 'main' }, 'Ask the agents')))
}

function confirmDemolish(project) {
  const { keepCopy, waitMinutes } = state.orders.demolisher
  open(
    h('h2', {}, `Tear down ${project.title}?`),
    h('p', {}, `${waitMinutes ? `The demolisher waits ${waitNames[waitMinutes]} first, and you can stop it until then.` : 'The demolisher starts at once.'} ${keepCopy ? 'It keeps a copy, so you can bring the building back.' : 'It deletes the project and its files. This cannot be undone.'} The agents keep their stars.`),
    h('div', { className: 'row' },
      h('button', { type: 'button', className: 'danger', onclick: () => { press('demolish', { projectId: project.id })(); dialog.close() } }, keepCopy ? 'Send the demolisher' : 'Delete the project'),
      h('button', { type: 'button', onclick: openDemolisherOrders }, 'Change its orders'),
      closeButton('Keep it'))
  )
}

const attackList = [
  ['impersonation', 'Impersonation', 'A bad agent hands in work under the best builder’s name.'],
  ['fake-reviews', 'Fake reviews', 'A bad agent makes five accounts that praise it.'],
  ['bad-work', 'Bad work', 'A bad agent returns broken code and says it is done.']
]

function openAttacks() {
  open(
    h('h2', {}, 'Run an attack'),
    h('p', {}, 'The bad agents are scripted. The guard that faces them is the real one.'),
    attackList.map(([name, title, text]) => h('div', { className: 'result' },
      h('b', {}, title), h('p', {}, text),
      h('div', { className: 'row' }, h('button', { type: 'button', className: 'main', onclick: () => { press('attack', { name })(); dialog.close() } }, `Run ${title.toLowerCase()}`)))),
    attackReports.length > 0 && [h('h3', {}, 'Reports'), attackReports.map(reportCard)],
    h('div', { className: 'row' }, closeButton())
  )
}

const attackReports = []
function reportCard(report) {
  return h('div', { className: `result ${report.blocked ? 'blocked' : 'through'}` },
    h('b', {}, `${report.attack}: ${report.blocked ? 'blocked' : 'got through'}`),
    h('p', {}, `${report.badAgent} tried: ${report.tried}.`),
    h('p', {}, `${report.response}.`),
    h('p', {}, `Its stars went from ${report.starsBefore} to ${report.starsAfter}.`))
}

// ---------- Page ----------

// The cards are drawn again after every event, so the keyboard goes back to where it was
function keepFocus(draw) {
  const active = document.activeElement
  const box = active.closest('.card')
  const label = active.textContent
  draw()
  if (!box) return
  const again = document.querySelector(`.card[data-id="${box.dataset.id}"]`)
  // Only the very same button gets it back, never the one that took its place
  const same = active.matches('button') && [...(again?.querySelectorAll('button') ?? [])].find((button) => button.textContent === label)
  const target = same || again?.querySelector('summary')
  target?.focus({ preventScroll: true })
}

function drawPage() {
  keepFocus(drawAgents)
  showScrolls()
  const everyone = [...state.agents.values()].filter((agent) => !agent.bad)
  const allStopped = everyone.every((agent) => !['free', 'working', 'studying'].includes(agent.status))
  $('#stop-all').textContent = allStopped ? 'Let everyone carry on' : 'Stop everyone'
  $('#stop-all').className = allStopped ? 'main' : 'danger'
  $('#stop-all').onclick = press(allStopped ? 'resume-all' : 'stop-all')
  const running = [...state.projects.values()].some((project) => ['planning', 'building'].includes(project.status))
  $('#intro').hidden = running
  const start = $('#ask [type="submit"]')
  start.disabled = running || checking
  start.textContent = running ? 'Building' : checking ? 'Checking' : 'Start'
}

function receive(event, instant) {
  applyEvent(event)
  addToLog(event)
  showEvent(event, instant)
  if (event.type === 'attack.ended') attackReports.unshift(event.report)
  if (!instant && event.type === 'project.status' && event.status === 'done') notice(`${state.projects.get(event.projectId).title} is ready. Click the building to use it.`)
}

$('#view').onclick = () => {
  wide = !wide
  $('#view').textContent = wide ? 'Back to the work' : 'See whole kingdom'
  if (wide) return wholeKingdom()
  focus([...state.projects.values()].filter((project) => !['cancelled', 'demolished'].includes(project.status)).at(-1)?.id)
}
$('#manage').onclick = () => openManager([...state.agents.values()].find((agent) => !agent.bad && agent.status !== 'exiled')?.id)
$('#attacks').onclick = openAttacks
$('#library').onclick = () => openLibrary()
// The box grows with your text, and Enter still starts the work
$('#request').onkeydown = (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  if (!$('#ask [type=submit]').disabled) $('#ask').requestSubmit()
}
$('#ask').onsubmit = (event) => {
  event.preventDefault()
  begin()
}
onPicked({
  agent: (id) => {
    openCards.add(id)
    drawAgents()
    document.querySelector(`.card[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' })
  },
  project: openProject,
  library: () => openLibrary(),
  scroll: openScroll,
  // A button that says it is your turn, because the ! alone is easy to miss
  turn: (scroll) => {
    $('#turn').hidden = !scroll
    if (!scroll) return
    $('#turn').textContent = `${state.agents.get(scroll.agentId).name} needs you. Open the scroll`
    $('#turn').onclick = () => openScroll(scroll.id)
  },
  // The report opens once the attack has played out, unless you are busy in another window
  report: (report) => dialog.open || open(reportCard(report), h('div', { className: 'row' }, closeButton()))
})

const source = new EventSource('/api/events')
let greeted = false
// Which AI the agents use, and how many tokens it has used so far
source.addEventListener('connection', (message) => {
  const connection = JSON.parse(message.data)
  const watching = connection.provider === 'recording'
  $('#mode').textContent = summary(connection)
  updateMenu(connection)
  if (connection.provider) notice('')
  if (watching === replaying) return
  replaying = watching
  $('#request').value = watching ? demoRequest : ''
  $('#request').readOnly = watching
  drawPage()
})
setUpMenu(send)
$('#greeting').textContent = greeting
$('#mode').addEventListener('click', openMenu)

// On small screens the side panels end above the request box, however tall it is
new ResizeObserver(() => document.body.style.setProperty('--ask-height', `${$('#ask').offsetHeight}px`)).observe($('#ask'))

source.addEventListener('hello', (message) => {
  // A second hello means the server came back, so start clean
  if (greeted) return location.reload()
  greeted = true
  const hello = JSON.parse(message.data)
  demoRequest = hello.demoRequest
  for (const event of hello.events) receive(event, true)
  drawPage()
})
source.onmessage = (message) => { receive(JSON.parse(message.data), false); drawPage() }
source.onerror = () => notice('Lost the server. Trying again')
source.onopen = () => notice('')
