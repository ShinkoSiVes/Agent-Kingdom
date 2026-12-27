// The starting menu: each person connects their own AI account here, or watches a recorded run.
// The key goes straight to the program on this computer and is not kept in the page

const choices = [
  { id: 'claude-plan', name: 'My Claude plan', hint: 'Uses the Claude Code sign-in on this computer. No key needed.' },
  { id: 'claude', name: 'Claude API key', hint: 'Get a key at platform.claude.com' },
  { id: 'openai', name: 'OpenAI API key', hint: 'Get a key at platform.openai.com' },
  { id: 'gemini', name: 'Gemini API key', hint: 'Get a key at aistudio.google.com' },
  { id: 'openrouter', name: 'OpenRouter API key', hint: 'Get a key at openrouter.ai' },
  { id: 'recording', name: 'Just watch', hint: 'Plays a run recorded earlier. No AI account needed, and it costs nothing.' }
]

const menu = document.createElement('dialog')
menu.id = 'menu'
menu.setAttribute('aria-labelledby', 'menu-title')
menu.innerHTML = `
  <h2 id="menu-title">Agent Kingdom</h2>
  <p>AI agents plan, code and design an app together. You approve the plan and can stop them any time.</p>
  <form id="connect">
    <fieldset><legend>Which AI should the agents use?</legend><div class="choices"></div></fieldset>
    <label id="key-box">API key
      <input id="key" type="password" autocomplete="off" spellcheck="false" maxlength="300">
      <small>Kept only in this program's memory until you close it. Never saved, and sent only to the AI you picked.</small>
    </label>
    <p class="problem" role="alert"></p>
    <div class="row"><button class="main" type="submit"></button><button id="close-menu" type="button">Back to the kingdom</button></div>
  </form>
  <form id="ready">
    <p class="connected"></p>
    <label>Model<select id="model"></select><small>Smaller models cost less. Bigger ones make fewer mistakes.</small></label>
    <p class="problem" role="alert"></p>
    <div class="row"><button class="main" type="submit">Enter the kingdom</button><button id="forget" type="button">Use something else</button></div>
  </form>`
document.body.append(menu)

const $ = (selector) => menu.querySelector(selector)
const connectForm = $('#connect')
const readyForm = $('#ready')
let call = async () => {}
let current = null

for (const { id, name, hint } of choices) {
  const label = document.createElement('label')
  const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'provider', value: id, checked: id === 'claude-plan' })
  const words = document.createElement('span')
  words.append(Object.assign(document.createElement('b'), { textContent: name }), Object.assign(document.createElement('small'), { textContent: hint }))
  label.append(input, words)
  $('.choices').append(label)
}

const picked = () => connectForm.elements.provider.value
const needsKey = () => !['claude-plan', 'recording'].includes(picked())

function showPick() {
  $('#key-box').hidden = !needsKey()
  $('#key').required = needsKey()
  $('#connect .main').textContent = picked() === 'recording' ? 'Watch the recorded run' : 'Connect'
  $('#connect .problem').textContent = ''
}

// Runs one request with its button switched off, and shows a problem next to it
async function send(form, action, body) {
  const button = form.querySelector('.main')
  const problem = form.querySelector('.problem')
  const words = button.textContent
  problem.textContent = ''
  button.disabled = true
  button.textContent = 'One moment…'
  try {
    await call(action, body)
    return true
  } catch (error) {
    problem.textContent = error.message
    return false
  } finally {
    button.disabled = false
    button.textContent = words
  }
}

connectForm.addEventListener('change', (event) => event.target.name === 'provider' && showPick())
connectForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const provider = picked()
  const key = $('#key').value.trim()
  if (!(await send(connectForm, 'connect', { provider, key }))) return
  $('#key').value = ''
  if (provider === 'recording') menu.close()
})
readyForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (await send(readyForm, 'choose', { model: $('#model').value })) menu.close()
})
$('#forget').addEventListener('click', () => send(readyForm, 'forget', {}))
$('#close-menu').addEventListener('click', () => menu.close())
// Until an AI is connected there is nothing behind the menu to go back to
menu.addEventListener('cancel', (event) => current?.provider || event.preventDefault())

function draw() {
  const connected = Boolean(current?.provider) && current.provider !== 'recording'
  connectForm.hidden = connected
  readyForm.hidden = !connected
  $('#close-menu').hidden = !current?.provider
  if (!connected) return showPick()
  $('.connected').textContent = `${current.name} is connected.`
  const empty = new Option('Pick a model', '')
  $('#model').replaceChildren(...(current.model ? [] : [empty]), ...current.models.map((id) => new Option(id, id)))
  $('#model').value = current.model
  $('#model').required = true
}

const short = (count) => (count < 1000 ? String(count) : `${(count / 1000).toFixed(1)}k`)

// Short text for the top bar: which AI is in use and what it has used
export function summary({ provider, model, used }) {
  if (!provider) return 'Connect an AI'
  if (provider === 'recording') return 'Recorded run'
  const tokens = used.input + used.output
  return `${model || 'Pick a model'}${tokens ? ` · ${short(tokens)} tokens` : ''}`
}

// Called whenever the server says the connection changed
export function updateMenu(connection) {
  const changed = current?.provider !== connection.provider || current?.model !== connection.model
  current = connection
  if (changed) draw()
  if (!connection.provider && !menu.open) menu.showModal()
}

export function openMenu() {
  draw()
  menu.showModal()
}

export const setUpMenu = (callServer) => (call = callServer)
