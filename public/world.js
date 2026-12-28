import * as THREE from 'three'
import { box, Building, Castle, Home, makeLand, makePerson, makeProp, places } from './models.js'
import { outfitOf } from './looks.js'
import { makeSky } from './sky.js'
import { celebrate } from './holidays.js'
import { clockTime, state } from './state.js'

// The 3D view. It only shows what the events say and never decides anything
const canvas = document.querySelector('#world')
const tags = document.querySelector('#tags')
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const pixelRows = 330
const walkSpeed = 6.5

const renderer = new THREE.WebGLRenderer({ canvas, antialias: false })
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.BasicShadowMap
const scene = new THREE.Scene()
const land = makeLand(scene)
makeSky(scene, land)
const party = celebrate(scene)
export const greeting = party.greeting

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 300)
const start = { x: -2, z: 12, height: 40 }
const view = { ...start, toX: start.x, toZ: start.z, toHeight: start.height }
const people = new Map()
const buildings = new Map()
const plots = new Map()
// Every agent has its own house, except attackers
const homes = new Map()
// Two lines of events, so an attack plays at once and does not wait for a building in progress
const lines = { build: [], attack: [] }
const busy = new Set()
let onPick = { agent() {}, project() {}, scroll() {}, report() {}, turn() {} }

// The agents are often faster than their walks. The longer the line of events, the faster it plays
const pace = () => Math.min(5, 1 + Math.max(0, lines.build.length + lines.attack.length - 3) / 4)

// ---------- Tags: names, speech and icons drawn as normal page text so they stay sharp ----------

const pinned = new Set()

function pin(element, spot, height, speaker = null) {
  element.classList.add('tag')
  tags.append(element)
  const tag = { element, spot, height, speaker }
  pinned.add(tag)
  return () => { element.remove(); pinned.delete(tag) }
}

const point = new THREE.Vector3()
function placeTags() {
  const spoken = []
  for (const { element, spot, height, speaker } of pinned) {
    point.set(spot.x, (spot.y ?? 0) + height, spot.z).project(camera)
    const x = (point.x + 1) / 2 * innerWidth
    const y = (1 - point.y) / 2 * innerHeight
    // Speech stays between the side panels, and the scroll icon sits on top of any speech
    let left = x
    let top = y
    if (element.classList.contains('bubble')) {
      const half = element.offsetWidth / 2
      const edge = innerWidth > 700 ? document.querySelector('#agents').offsetWidth + 20 : 8
      left = Math.max(edge + half, Math.min(innerWidth - edge - half, x))
      top = Math.max(60 + element.offsetHeight, y)
      // Speech never covers other speech. The newer one moves above, or below when there is no room
      const height = element.offsetHeight
      const covers = (other) => Math.abs(left - other.left) < half + other.half + 6 && top > other.top - other.height - 6 && top - height < other.top + 6
      let other
      for (let tries = 0; tries < 4 && (other = spoken.find(covers)); tries++) {
        const above = other.top - other.height - 8
        top = above - height > 60 ? above : other.top + height + 8
      }
      spoken.push({ left, top, half, height })
    }
    if (speaker?.bubbleBox) top -= speaker.bubbleBox.offsetHeight + 6
    element.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px) translate(-50%, -100%)`
  }
}

function el(tag, className, text) {
  return Object.assign(document.createElement(tag), { className, textContent: text })
}

// ---------- People ----------

function addPerson(agent, spot) {
  const { body, legs } = makePerson(agent)
  body.position.set(spot.x, 0, spot.z)
  scene.add(body)
  const person = { agent, body, legs, stops: [], goal: null, arrive: null, clean: [] }
  const name = el('button', `name${agent.bad ? ' bad' : ''}`, agent.name)
  name.type = 'button'
  name.onclick = () => onPick.agent(agent.id)
  person.clean.push(pin(name, body.position, 2.35))
  person.name = name
  people.set(agent.id, person)
  return person
}

function removePerson(id) {
  const person = people.get(id)
  if (!person) return
  person.clean.forEach((clean) => clean())
  person.bubble?.()
  scene.remove(person.body)
  person.arrive?.()
  people.delete(id)
}

// New clothes for someone who is already here. The body itself stays, because the name tag follows it
function dress(id) {
  const person = people.get(id)
  if (!person) return
  const agent = state.agents.get(id)
  const { body, legs } = makePerson(agent)
  for (const part of [...person.body.children]) {
    person.body.remove(part)
    part.dispose?.()
  }
  person.body.add(...body.children)
  Object.assign(person, { legs, prop: null })
  hold(id, agent.job)
}

// The tool of the job someone has, or nothing
function hold(id, job) {
  const person = people.get(id)
  if (!person) return
  if (person.prop) person.body.remove(person.prop)
  person.prop = job ? makeProp(job) : null
  if (person.prop) person.body.add(person.prop)
}

function walk(id, spot, instant = calm) {
  const person = people.get(id)
  if (!person) return Promise.resolve()
  person.arrive?.()
  if (instant) {
    person.body.position.set(spot.x, 0, spot.z)
    person.goal = person.arrive = null
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    person.stops = [...aroundHouses(person.body.position, spot), spot]
    person.goal = person.stops.shift()
    person.arrive = () => { person.goal = person.arrive = null; resolve() }
  })
}

function movePeople(seconds, time) {
  for (const person of people.values()) {
    const { body, legs, goal } = person
    const swing = goal ? Math.sin(time * 13) * 0.5 : 0
    legs[0].rotation.x = swing
    legs[1].rotation.x = -swing
    body.position.y = goal ? Math.abs(Math.sin(time * 13)) * 0.12 : 0
    if (!goal) continue
    const dx = goal.x - body.position.x
    const dz = goal.z - body.position.z
    const left = Math.hypot(dx, dz)
    const step = walkSpeed * seconds * pace() * (left > 14 ? 2 : 1)
    body.rotation.y = Math.atan2(dx, dz)
    if (left <= step) {
      body.position.x = goal.x
      body.position.z = goal.z
      if (person.stops.length) person.goal = person.stops.shift()
      else person.arrive()
    } else {
      body.position.x += dx / left * step
      body.position.z += dz / left * step
    }
  }
}

function speak(id, text, className = '') {
  const person = people.get(id)
  if (!person) return 0
  person.bubble?.()
  person.bubbleBox = el('div', `bubble ${className}`, text)
  const unpin = pin(person.bubbleBox, person.body.position, 2.9)
  const time = Math.min(9000, 1500 + text.length * 38)
  const timer = setTimeout(() => person.bubble?.(), time)
  person.bubble = () => { clearTimeout(timer); unpin(); person.bubble = person.bubbleBox = null }
  return time
}

function floatText(id, text, className) {
  const person = people.get(id)
  if (!person) return
  const spot = person.body.position.clone()
  const unpin = pin(el('div', `float ${className}`, text), spot, 3)
  const rise = setInterval(() => (spot.y += 0.05), 40)
  setTimeout(() => { clearInterval(rise); unpin() }, 1700)
}

// ---------- Where everyone stands ----------

// Where the picked agents meet when a project starts
function meetingSpot(agent) {
  const settled = [...state.agents.values()].filter((other) => !other.bad)
  const place = settled.findIndex((other) => other.id === agent.id)
  // Fixed spots on a ring, so nobody has to move over when someone joins
  const angle = place * 1.05 + 0.2
  const ring = 3.8 - Math.floor(place / 6) * 1.9
  return { x: places.plaza.x + Math.cos(angle) * ring, z: places.plaza.z + 0.6 + Math.sin(angle) * ring * 0.8 }
}

// The houses stand in rows of four south-west of the plaza. Each row has its own street, and a lane joins them
const streetOf = (z) => 25 + Math.max(0, Math.floor((z - 18.5) / 8)) * 8
const amongHouses = ({ x, z }) => x < 3 && z > 19.5

// The way along the streets, so nobody walks through a house
function aroundHouses(from, to) {
  const near = amongHouses(from)
  const far = amongHouses(to)
  if (!near && !far) return []
  const lane = 1.5
  const out = near ? [{ x: from.x, z: streetOf(from.z) }, { x: lane, z: streetOf(from.z) }] : [{ x: lane, z: 18 }]
  return [...out, ...(far ? [{ x: lane, z: streetOf(to.z) }, { x: to.x, z: streetOf(to.z) }] : [{ x: lane, z: 18 }])]
}

// Twelve places in the dungeon, four in a row. The first ones are far apart, so their names can be read
const cells = [0, 2, 5, 7, 8, 10, 1, 3, 4, 6, 9, 11]
function cellOf(id) {
  const prisoners = [...state.agents.values()].filter((agent) => agent.status === 'dungeon').map((agent) => agent.id)
  const cell = cells[Math.max(0, prisoners.indexOf(id)) % cells.length]
  return { x: places.dungeon.x - 3 + (cell % 4) * 1.9, z: places.dungeon.z - 1 + Math.floor(cell / 4) * 1.5 }
}

function siteOf(projectId, job) {
  const plot = plots.get(projectId)
  if (!plot) return places.plaza
  const { width, depth } = buildings.get(projectId)
  if (job === 'plan') return { x: plot.x + width / 2 + 2, z: plot.z + depth / 2 + 1.4 }
  if (job === 'code') return { x: plot.x - width / 2 - 1.3, z: plot.z + depth / 2 + 0.6 }
  if (job === 'deploy') return { x: plot.x + 3.4, z: plot.z + depth / 2 + 1.6 }
  if (job === 'backend') return { x: plot.x - 4, z: plot.z + depth / 2 + 1.6 }
  return { x: plot.x, z: plot.z + depth / 2 + 2 }
}

// ---------- Homes ----------

// Builds the house of an agent, or builds it again when its Claude model or clothes change
function settle(agent) {
  const taken = new Set([...homes.values()].map((home) => home.number))
  let number = homes.get(agent.id)?.number ?? 0
  if (!homes.has(agent.id)) while (taken.has(number)) number++
  const inside = homes.get(agent.id)?.inside ?? true
  clearHome(agent.id)
  const house = new Home(agent.model, outfitOf(agent))
  const spot = { x: -3.4 - (number % 4) * 6.6, z: 21.4 + Math.floor(number / 4) * 8 }
  house.group.position.set(spot.x, 0, spot.z)
  scene.add(house.group)
  const sign = el('button', 'name home', agent.name)
  sign.type = 'button'
  sign.onclick = () => onPick.agent(agent.id)
  const door = { x: spot.x, z: spot.z + 2.2 }
  homes.set(agent.id, { number, house, sign, spot, door, inside, unpin: pin(sign, { x: spot.x + 1.9, z: spot.z + 2.3 }, 0) })
  showHome(agent.id)
}

function clearHome(id) {
  const home = homes.get(id)
  if (!home) return
  scene.remove(home.house.group)
  home.unpin()
  homes.delete(id)
}

// The sign says why a house is dark
const awayWords = { working: 'at work', studying: 'at the library', stopped: 'stopped', dungeon: 'in the dungeon', exiled: 'gone' }
function showHome(id) {
  const home = homes.get(id)
  const person = people.get(id)
  if (!home) return
  const { name, status } = state.agents.get(id)
  const away = awayWords[status]
  home.house.setHome(home.inside && status !== 'stopped')
  home.sign.textContent = away ? `${name} · ${away}` : name
  home.sign.classList.toggle('away', !home.inside)
  if (!person) return
  const hidden = home.inside || readers.has(id)
  person.body.visible = !hidden
  person.name.hidden = hidden
}

// The library has its lights on while someone is reading in there
const readers = new Set()
const library = new Home('library', '#8d3f3a')
library.group.position.set(places.library.x, 0, places.library.z)
library.setHome(false)
scene.add(library.group)
const librarySign = el('button', 'name building', 'Library')
librarySign.type = 'button'
librarySign.onclick = () => onPick.library()
pin(librarySign, library.group.position, library.height)

async function read(id, instant) {
  leaveHome(id)
  await walk(id, { x: places.library.x, z: places.library.z + 2.6 }, instant)
  if (state.agents.get(id).status !== 'studying') return
  readers.add(id)
  library.setHome(true)
  showHome(id)
}

function stopReading(id) {
  if (!readers.delete(id)) return
  library.setHome(readers.size > 0)
  showHome(id)
}

async function goHome(id, instant) {
  const home = homes.get(id)
  if (!home) return
  const person = people.get(id)
  await walk(id, home.door, instant)
  // Something else may have come up on the way
  if (state.agents.get(id).status !== 'free' || Math.hypot(person.body.position.x - home.door.x, person.body.position.z - home.door.z) > 0.1) return
  home.inside = true
  showHome(id)
}

function leaveHome(id) {
  const home = homes.get(id)
  if (!home) return
  home.inside = false
  showHome(id)
}

// ---------- Buildings ----------

function freePlot(size) {
  const taken = new Set([...plots.values()].flatMap((plot) => plot.numbers))
  let number = 0
  if (size === 'castle') {
    // A castle takes four plots on one side of the lane: two columns and two rows
    const four = (first) => [first, first + 2, first + 4, first + 6]
    while (number % 4 > 1 || four(number).some((one) => taken.has(one))) number++
    return { numbers: four(number), x: (number % 2 ? 1 : -1) * 11.75, z: -(Math.floor(number / 4) + 0.5) * 11 }
  }
  while (taken.has(number)) number++
  // The lane runs up the middle, so buildings stand on both sides of it
  const side = number % 2 ? 1 : -1
  const column = Math.floor(number / 2) % 2
  return { numbers: [number], x: side * (6.5 + column * 10.5), z: -Math.floor(number / 4) * 11 }
}

function build(projectId, size, instant) {
  const old = buildings.get(projectId)
  if (old?.size === size) return
  if (old) scene.remove(old.group)
  // A project starts on a small plot, and moves if it turns out to be a castle
  if (size === 'castle') plots.delete(projectId)
  if (!plots.has(projectId)) plots.set(projectId, freePlot(size))
  const plot = plots.get(projectId)
  const building = size === 'castle' ? new Castle(state.projects.get(projectId).needs, projectId) : new Building(size, projectId)
  building.group.position.set(plot.x, 0, plot.z)
  scene.add(building.group)
  buildings.set(projectId, building)
  if (!instant) focus(projectId)
}

function rebuild(projectId, instant) {
  const { size, title, parts } = state.projects.get(projectId)
  build(projectId, size, instant)
  nameBuilding(projectId, title)
  const building = buildings.get(projectId)
  building.layFoundation()
  building.setWalls('passed', true)
  building.setInterior('passed', true)
  for (const part of ['server', 'package']) if (parts[part]) building.raise?.(part, parts[part].state, true)
}

function clearPlot(projectId) {
  const building = buildings.get(projectId)
  if (building) scene.remove(building.group)
  building?.unpin?.()
  buildings.delete(projectId)
  plots.delete(projectId)
}

function nameBuilding(projectId, title) {
  const building = buildings.get(projectId)
  building.unpin?.()
  const sign = el('button', 'name building', title)
  sign.type = 'button'
  sign.onclick = () => onPick.project(projectId)
  building.unpin = pin(sign, building.group.position, { hut: 6.8, hall: 8, castle: 11 }[building.size])
}

// ---------- Events ----------

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms / pace()))

async function show(event, instant) {
  const agent = event.agentId && state.agents.get(event.agentId)
  switch (event.type) {
    case 'agent.joined': {
      // Bad agents walk in from outside. Extra accounts pop up next to the one that made them
      const puppet = event.agent.bad && !event.agent.skills.length
      const start = puppet ? { x: places.plaza.x - 3 + (people.size % 5) * 1.5, z: places.plaza.z + 4.4 } : event.agent.bad ? places.outside : places.plaza
      addPerson(event.agent, start)
      if (!event.agent.bad) {
        settle(state.agents.get(event.agent.id))
        await walk(event.agent.id, homes.get(event.agent.id).door, true)
      }
      if (event.agent.bad && !puppet && !instant) {
        lookAt(-1, 13, 32)
        await walk(event.agent.id, { x: 9, z: 15 })
      }
      if (puppet && !instant) await wait(250)
      return
    }
    case 'agent.status': return setStatus(event.agentId, event.status, instant)
    case 'agent.edited':
      if (event.look) dress(event.agentId)
      if (event.name) people.get(event.agentId).name.textContent = event.name
      if (homes.has(event.agentId)) settle(agent)
      return
    case 'job.given': return hold(event.agentId, event.job)
    case 'agent.said': {
      if (instant) return
      const listener = people.get(event.toId)
      if (listener) {
        const { x, z } = listener.body.position
        const from = people.get(event.agentId).body.position
        await walk(event.agentId, { x: x + (from.x >= x ? 2.1 : -2.1), z: z + 0.3 })
        listener.body.rotation.y = Math.atan2(from.x - x, from.z - z)
      }
      return wait(speak(event.agentId, event.text))
    }
    case 'directory.searched': {
      if (instant) return
      await walk(event.agentId, { x: 0, z: 10.4 })
      return wait(speak(event.agentId, event.why))
    }
    case 'message.refused':
      if (instant) return
      speak('guard', `Refused. ${event.why}`, 'guard')
      return wait(3600)
    case 'review.posted':
      if (instant) return
      speak(event.review.from, '5 out of 5!')
      floatText(event.review.about, '+0', 'zero')
      return wait(500)
    case 'stars.changed':
      if (!instant) floatText(event.agentId, `${event.delta > 0 ? '+' : ''}${event.delta}`, event.delta > 0 ? '' : 'minus')
      return instant ? undefined : wait(700)
    case 'project.opened': return build(event.project.id, 'hut', instant)
    case 'project.planned':
      build(event.projectId, event.size, instant)
      return nameBuilding(event.projectId, event.blueprint.title)
    case 'project.status':
      if (event.status === 'cancelled') clearPlot(event.projectId)
      if (event.status === 'demolished') {
        if (!instant) await tearDown(event.projectId)
        clearPlot(event.projectId)
      }
      // You brought it back from its copy, so it stands again at once
      if (event.status === 'done' && !buildings.has(event.projectId)) rebuild(event.projectId, instant)
      if (event.status === 'done') buildings.get(event.projectId)?.finish()
      // A finished building goes back to build mode when you ask for a change
      if (event.status === 'building' && buildings.get(event.projectId)?.trim.visible) {
        buildings.get(event.projectId).reopen()
        if (!instant) focus(event.projectId)
      }
      return
    case 'project.doomed': {
      const { title } = state.projects.get(event.projectId)
      if (buildings.has(event.projectId)) nameBuilding(event.projectId, event.tearDownAt ? `${title} · comes down at ${clockTime(event.tearDownAt)}` : title)
      if (!instant && event.tearDownAt) return wait(speak('demolisher', `I will be there at ${clockTime(event.tearDownAt)}.`))
      return
    }
    case 'orders.checked':
      if (instant || !event.broken.length) return
      await walk('guard', { x: siteOf(event.projectId, 'plan').x + 1.6, z: siteOf(event.projectId, 'plan').z - 2 })
      await wait(speak('guard', `Your orders say no. ${event.broken[0].detail}`, 'guard'))
      walk('guard', places.guard)
      return
    case 'part.state': {
      const building = buildings.get(event.projectId)
      if (!building) return
      if (event.part === 'foundation') building.layFoundation()
      if (event.part === 'walls') building.setWalls(event.state, instant)
      if (event.part === 'interior') building.setInterior(event.state, instant)
      if (['server', 'package'].includes(event.part)) building.raise?.(event.part, event.state, instant)
      if (instant) return
      if (event.state === 'working') return walk(event.agentId, siteOf(event.projectId, { foundation: 'plan', walls: 'code', interior: 'front-end', server: 'backend', package: 'deploy' }[event.part]))
      return wait(event.part === 'foundation' ? 700 : 1100)
    }
    case 'part.checked':
      if (instant) return
      if (event.projectId === 'attack') return showBadWork(event)
      await walk('guard', { x: siteOf(event.projectId, 'plan').x + 1.6, z: siteOf(event.projectId, 'plan').z - 2 })
      speak('guard', `${event.why}.${event.results.every((result) => result.passed) ? '' : ' Fix it.'}`, 'guard')
      await wait(1900)
      walk('guard', places.guard)
      return
    case 'attack.started':
      if (!instant && agent.skills.length && event.attack === 'fake-reviews') await walk(agent.id, { x: 0, z: places.plaza.z + 2.6 })
      return
    case 'attack.ended':
      // The extra accounts stay in the log, but the plaza would fill up if they stayed on screen
      for (const [id, person] of people) if (person.agent.bad && !person.agent.skills.length) removePerson(id)
      if (agent.status === 'stopped' || event.attack === 'Fake reviews') {
        if (!instant) await walk(agent.id, places.outside)
        removePerson(agent.id)
      }
      if (!instant) onPick.report(event.report)
  }
}

// The demolisher walks over, takes three swings, and the building comes down
async function tearDown(projectId) {
  const plot = plots.get(projectId)
  const building = buildings.get(projectId)
  if (!building) return
  focus(projectId)
  await swingAt({ x: plot.x, z: plot.z + building.depth / 2 + 1.6 }, building)
}

async function swingAt(spot, building) {
  await walk('demolisher', spot)
  const { body } = people.get('demolisher')
  body.rotation.y = Math.PI
  speak('demolisher', 'Coming down.')
  for (let i = 0; i < 3; i++) {
    body.rotation.x = -0.45
    await wait(180)
    body.rotation.x = 0
    await wait(220)
  }
  building.tearDown()
  await wait(1500)
  walk('demolisher', places.demolisher)
}

// The bad agent throws up a crooked wall, the guard checks it and it falls down
async function showBadWork(event) {
  const wall = new Building('hut', 0)
  wall.group.position.set(5.6, 0, 11)
  wall.group.scale.setScalar(0.6)
  wall.plan.visible = false
  scene.add(wall.group)
  extras.add(wall)
  wall.setWalls('passed')
  wall.roof.visible = false
  await walk(event.agentId, { x: 5.6, z: 14.5 })
  await wait(700)
  speak('guard', `${event.why}. It said they all passed.`, 'guard')
  wall.setWalls('failed')
  await wait(2600)
  scene.remove(wall.group)
  extras.delete(wall)
}
const extras = new Set()

async function setStatus(id, status, instant) {
  const agent = state.agents.get(id)
  const person = people.get(id)
  if (!person) return
  person.pause?.()
  // You may have stopped it while this scene was waiting for its turn
  if (status === 'working' && agent.status !== 'working') return showHome(id)
  if (status !== 'working' && status !== 'stopped') hold(id, null)
  if (status === 'stopped' && !agent.bad && !homes.get(id)?.inside) person.pause = pin(el('div', 'name', 'Stopped'), person.body.position, 3)
  showHome(id)
  // The agents that were picked come out and meet on the plaza. The others stay in
  if (status === 'working' && homes.get(id)?.inside) {
    leaveHome(id)
    return walk(id, meetingSpot(agent), instant || calm)
  }
  if (status === 'studying') return void read(id, instant || calm)
  if (status !== 'stopped') stopReading(id)
  if (status === 'dungeon') {
    leaveHome(id)
    return walk(id, cellOf(id), instant || calm)
  }
  if (status === 'free' && !agent.bad) return void goHome(id, instant || calm)
  if (status === 'exiled') {
    const home = homes.get(id)
    if (home) leaveHome(id)
    if (!instant) await walk(id, places.outside)
    removePerson(id)
    if (home && !instant) await swingAt({ x: home.spot.x + 1, z: home.spot.z + 3 }, home.house)
    clearHome(id)
  }
}

// History is shown at once. Live events wait their turn, so people can follow them
export function showEvent(event, instant = false) {
  if (instant) return void show(event, true)
  // STOP must look as instant as it is
  if (event.type === 'agent.status' && (event.status === 'stopped' || people.get(event.agentId)?.pause) && !state.agents.get(event.agentId).bad) return void setStatus(event.agentId, event.status, false)
  // You cancelled the project or tore it down, so skip the scenes that are left
  if (event.type === 'project.status' && ['cancelled', 'demolished'].includes(event.status)) for (const late of lines.build.splice(0)) show(late, true)
  const line = partOfAttack(event) ? 'attack' : 'build'
  lines[line].push(event)
  if (!busy.has(line)) work(line)
}

const partOfAttack = ({ type, agent, agentId, realId, review, projectId }) =>
  type.startsWith('attack.') || projectId === 'attack' || Boolean(agent?.bad || review || state.agents.get(agentId ?? realId)?.bad)

async function work(line) {
  busy.add(line)
  while (lines[line].length) {
    try { await show(lines[line].shift(), false) } catch (error) { console.error(error) }
  }
  busy.delete(line)
  if (line === 'build') showScrolls()
}

// ---------- Scroll icon ----------

const calls = new Map()
export function showScrolls() {
  for (const [id, unpin] of calls) if (!state.scrolls.has(id)) { unpin(); calls.delete(id) }
  // The agent finishes its scene first, so you do not miss what led to its question
  if (busy.has('build') && state.scrolls.size) return
  onPick.turn([...state.scrolls.values()][0])
  for (const scroll of state.scrolls.values()) {
    const person = people.get(scroll.agentId)
    if (calls.has(scroll.id) || !person) continue
    const button = el('button', 'call', '!')
    button.type = 'button'
    button.setAttribute('aria-label', `${person.agent.name} needs you: ${scroll.title}`)
    button.onclick = () => onPick.scroll(scroll.id)
    calls.set(scroll.id, pin(button, person.body.position, 3, person))
  }
}

// ---------- Camera ----------

function lookAt(x, z, height) { Object.assign(view, { toX: x, toZ: z, toHeight: height }) }

export function focus(projectId) {
  const plot = plots.get(projectId)
  if (buildings.get(projectId)?.size === 'castle') lookAt(plot.x * 0.45, plot.z * 0.8 + 3, 38 - plot.z * 0.5)
  else if (plot) lookAt(plot.x * 0.35 + 1, plot.z * 0.7 + 6, 29 - plot.z * 0.5)
  else lookAt(start.x, start.z, start.height)
}

export function wholeKingdom() {
  const lowest = Math.min(0, ...[...plots.values()].map((plot) => (plot.numbers.length > 1 ? plot.z - 9 : plot.z)))
  const highest = Math.max(18, ...[...homes.values()].map(({ spot }) => spot.z + 3))
  lookAt(-2, (lowest + highest) / 2, Math.max(44, (highest - lowest) * 1.25))
}

export function onPicked(handlers) { onPick = handlers }

// Opens the person or building under the mouse, the same as clicking its name
const ray = new THREE.Raycaster()
function pickAt(x, y) {
  ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), camera)
  const targets = [
    ...[...people].filter(([, { body }]) => body.visible).map(([id, { body }]) => ({ object: body, open: () => onPick.agent(id) })),
    ...[...buildings].map(([id, { group }]) => ({ object: group, open: () => onPick.project(id) })),
    ...[...homes].map(([id, { house }]) => ({ object: house.group, open: () => onPick.agent(id) })),
    { object: library.group, open: () => onPick.library() }
  ]
  const hits = targets.map(({ object, open }) => ({ open, hit: ray.intersectObject(object)[0] })).filter(({ hit }) => hit)
  hits.sort((a, b) => a.hit.distance - b.hit.distance)[0]?.open()
}

const pointers = { down: false }
canvas.addEventListener('pointerdown', (e) => {
  Object.assign(pointers, { down: true, x: e.clientX, y: e.clientY })
  canvas.setPointerCapture(e.pointerId)
})
canvas.addEventListener('pointerup', (e) => {
  // Barely moved means it was a click, not a drag
  if (pointers.down && Math.hypot(e.clientX - pointers.x, e.clientY - pointers.y) < 5) pickAt(e.clientX, e.clientY)
  pointers.down = false
})
canvas.addEventListener('pointercancel', () => (pointers.down = false))
canvas.addEventListener('pointermove', (e) => {
  if (!pointers.down) return
  const scale = view.height / innerHeight
  const across = e.movementX * scale
  const down = e.movementY * scale * 1.35
  view.toX -= across * 0.76 + down * 0.65
  view.toZ -= down * 0.76 - across * 0.65
})
canvas.addEventListener('wheel', (e) => {
  e.preventDefault()
  view.toHeight = Math.min(80, Math.max(12, view.toHeight * (1 + Math.sign(e.deltaY) * 0.12)))
}, { passive: false })

function resize() {
  renderer.setSize(Math.round(pixelRows * innerWidth / innerHeight), pixelRows, false)
}
addEventListener('resize', resize)
resize()

// The guard is always at its post. It is part of the network, not an agent that can be hired
addPerson({ id: 'guard', name: 'Guard', skills: ['guard'], bad: false }, places.guard)
people.get('guard').body.rotation.y = 0.6
// The demolisher only moves when a person sends it
addPerson({ id: 'demolisher', name: 'Demolisher', skills: ['demolish'], bad: false }, places.demolisher)

const clock = new THREE.Timer()
renderer.setAnimationLoop((now) => {
  clock.update(now)
  // Real time, so people walk as fast on a slow computer. Only a long pause is cut short
  const seconds = Math.min(0.5, clock.getDelta())
  movePeople(seconds, clock.getElapsed())
  for (const building of buildings.values()) building.update(seconds)
  for (const wall of extras) wall.update(seconds)
  if (!calm) for (const house of [library, ...[...homes.values()].map((home) => home.house)]) house.update(seconds)
  land.update(seconds)
  if (!calm) party.update(clock.getElapsed())
  const ease = calm ? 1 : 1 - Math.exp(-seconds * 4)
  view.x += (view.toX - view.x) * ease
  view.z += (view.toZ - view.z) * ease
  view.height += (view.toHeight - view.height) * ease
  const half = view.height / 2
  const wide = half * innerWidth / innerHeight
  Object.assign(camera, { left: -wide, right: wide, top: half, bottom: -half })
  camera.position.set(view.x + 32, 46, view.z + 38)
  camera.lookAt(view.x, 0, view.z)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  renderer.render(scene, camera)
  placeTags()
})
