import * as THREE from 'three'
import { draw } from './models.js'

// The land around the buildings. The village is always the same, the nature around it is random

export const places = {
  plaza: { x: 0, z: 13 },
  guard: { x: 12.2, z: 17 },
  demolisher: { x: 5.6, z: 17.4 },
  gate: { x: 16, z: 13 },
  outside: { x: 25, z: 13 },
  dungeon: { x: -15, z: 13 },
  library: { x: 11.2, z: 8 }
}

// ---------- Where nature may grow ----------

// The ground that is drawn. Outside it there is only a plain green background
const ground = { left: -58, right: 48, top: -70, bottom: 58 }

// Every part of the village as a rectangle: left, right, top, bottom
const village = [
  [-22.5, 22.5, -48.5, 5], // Building plots on both sides of the lane
  [-14, 26, 12, 16], // The road
  [-6, 14, 7, 19], // The plaza, the guard and the demolisher
  [14.5, 17.6, 5.5, 21.5], // The gate
  [-20, -10, 9.5, 16.5], // The dungeon
  [8, 14.5, 5, 11], // The library
  [-36, 4, 18, 37] // The houses
]
const keepAway = 3
const reach = 18

const distanceTo = (x, z, [left, right, top, bottom]) => Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - z, 0, z - bottom))
const toVillage = (x, z) => Math.min(...village.map((part) => distanceTo(x, z, part)))
const onRoadOut = (x, z, gap) => distanceTo(x, z, [26, ground.right, 12, 16]) < gap

// Nature is a band around the village: never close to it, and never far from it
function isWild(x, z, gap = 0) {
  const distance = toVillage(x, z)
  return distance >= keepAway + gap && distance <= reach && !onRoadOut(x, z, keepAway + gap)
}

// ---------- Chance ----------

// The same seed always gives the same land. Add ?seed=123 to the address to choose one
function randomFrom(seed) {
  let number = 2166136261
  for (const letter of String(seed)) number = Math.imul(number ^ letter.charCodeAt(0), 16777619) >>> 0
  return () => {
    number = (number + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(number ^ (number >>> 15), number | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const pick = (random, list) => list[Math.floor(random() * list.length)]
const between = (random, low, high) => low + random() * (high - low)

// ---------- Ground ----------

// A fixed speckle for the pixels of the ground
const noise = (x, y) => Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1

// How far a spot is inside the road, a lane, a street or the plaza. Below zero is grass
function pathDepth(x, z) {
  const road = x > -14 ? 2 - Math.abs(z - 14) : -9
  const lane = z < 14 && z > -49 ? 1.5 - Math.abs(x) : -9
  // The way to the houses, and the two streets in front of them
  const homeLane = z > 17 ? Math.min(1.1 - Math.abs(x - 1.5), 34 - z) : -9
  const homeStreets = Math.min(1 - Math.min(Math.abs(z - 25), Math.abs(z - 33)), x + 26, 2.6 - x)
  return Math.max(road, lane, homeLane, homeStreets, 6 - Math.hypot(x, z - 13))
}

// 1 in the middle of a pond, 0 at its edge
const pondDepth = (ponds, x, z) => Math.max(-9, ...ponds.map((pond) => 1 - Math.hypot((x - pond.x) / pond.wide, (z - pond.z) / pond.deep) + Math.sin(x * 1.7 + z) * 0.06))

function groundColor(x, z, { ponds, shift }) {
  const speck = noise(x, z)
  const depth = pathDepth(x, z)
  if (depth > 0 && depth < 0.5) return speck > 0.4 ? '#b8965f' : '#a98a58'
  if (depth > 0) {
    const fromMiddle = Math.hypot(x, z - 13)
    if (Math.abs(fromMiddle - 4.6) < 0.3 || fromMiddle < 0.9) return '#c09a62'
    return speck > 0.95 ? '#b9b3a2' : speck > 0.5 ? '#d3b57f' : '#cbab74'
  }
  const water = pondDepth(ponds, x, z)
  if (water > 0.12) return speck > 0.93 ? '#a5dcf0' : water > 0.5 ? '#4a9ccb' : '#5cb0d8'
  if (water > -0.08) return speck > 0.5 ? '#d8c48c' : '#c9b47c'
  const meadow = Math.sin(x * 0.31 + z * 0.12 + shift) + Math.sin(z * 0.27 - x * 0.09 + shift) > 0.7
  const greens = meadow ? ['#86bd68', '#8dc26e', '#82b864'] : ['#7fb562', '#78ad5b', '#74a858']
  return speck > 0.97 ? '#659a4b' : greens[Math.floor(speck * 3)]
}

function makeGround(wild) {
  const wide = ground.right - ground.left
  const deep = ground.bottom - ground.top
  const canvas = Object.assign(document.createElement('canvas'), { width: wide * 2, height: deep * 2 })
  const ctx = canvas.getContext('2d')
  for (let x = 0; x < wide * 2; x++) for (let y = 0; y < deep * 2; y++) {
    const [left, top] = [ground.left + x / 2, ground.top + y / 2]
    // Past the last trees the pixels thin out into the plain background
    if (noise(top, left) * 5 > reach + 3 - toVillage(left, top)) continue
    ctx.fillStyle = groundColor(left, top, wild)
    ctx.fillRect(x, y, 1, 1)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.magFilter = texture.minFilter = THREE.NearestFilter
  texture.colorSpace = THREE.SRGBColorSpace
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(wide, deep), new THREE.MeshLambertMaterial({ map: texture, alphaTest: 0.5 }))
  mesh.position.set((ground.left + ground.right) / 2, 0, (ground.top + ground.bottom) / 2)
  mesh.rotation.x = -Math.PI / 2
  mesh.receiveShadow = true
  return mesh
}

// ---------- Plants and rocks, each a list of [position, size, color] around 0, 0 ----------

const greens = [['#3f7d43', '#4a8c4a'], ['#4a8c4a', '#58994f'], ['#5b8f3a', '#6da347'], ['#2f6b4a', '#397a55']]
const blossoms = [['#d98aa6', '#eba6bd'], ['#d9a441', '#e8ba5c'], ['#c9683f', '#dc7f52']]
const petals = ['#f4f1e6', '#ffd95c', '#f59ac0', '#b79cf0', '#ff8f6b']

const trees = {
  round: (random) => {
    const [dark, light] = pick(random, random() < 0.2 ? blossoms : greens)
    return [[[0, 0, 0], [0.7, 1.6, 0.7], '#6b4526'], [[0, 1.4, 0], [2.6, 1.5, 2.6], dark], [[0, 2.9, 0], [1.6, 1.1, 1.6], light], [[1, 2.1, 0.9], [1.1, 0.9, 1.1], light]]
  },
  pine: (random) => {
    const [dark, light] = pick(random, greens.slice(2))
    return [[[0, 0, 0], [0.6, 1.3, 0.6], '#5b3a21'], ...[2.7, 2, 1.3, 0.6].map((wide, i) => [[0, 1.1 + i * 0.9, 0], [wide, 0.9, wide], i % 2 ? light : dark])]
  },
  birch: (random) => {
    const [dark, light] = pick(random, greens)
    return [[[0, 0, 0], [0.4, 2.4, 0.4], '#ece8dc'], [[0, 0.9, 0], [0.43, 0.16, 0.43], '#4b4d5c'], [[0, 1.7, 0], [0.43, 0.12, 0.43], '#4b4d5c'], [[0, 2.1, 0], [1.7, 1.5, 1.7], light], [[0.2, 3.6, 0], [1, 0.7, 1], dark]]
  },
  tall: (random) => {
    const [dark, light] = pick(random, greens)
    return [[[0, 0, 0], [0.5, 1, 0.5], '#6b4526'], [[0, 0.9, 0], [1.4, 2.2, 1.4], dark], [[0, 3.1, 0], [1, 1.4, 1], light]]
  },
  stump: () => [[[0, 0, 0], [0.9, 0.5, 0.9], '#6b4526'], [[0, 0.5, 0], [0.7, 0.06, 0.7], '#c9a56a']]
}

function bush(random) {
  const [dark, light] = pick(random, greens)
  const parts = [[[0, 0, 0], [1.3, 0.7, 1.1], dark], [[0.3, 0.6, 0.1], [0.7, 0.35, 0.7], light], [[-0.7, 0, 0.3], [0.6, 0.45, 0.6], light]]
  if (random() < 0.4) parts.push([[0.2, 0.4, 0.58], [0.16, 0.16, 0.08], '#d43c3c'], [[-0.4, 0.3, 0.6], [0.16, 0.16, 0.08], '#d43c3c'])
  return parts
}

const rock = () => [[[0, 0, 0], [1.2, 0.7, 1], '#9a9d94'], [[0.1, 0.7, 0], [0.7, 0.35, 0.6], '#aeb1a8'], [[0.8, 0, 0.4], [0.5, 0.35, 0.5], '#8b8e86']]
const flower = (random) => [[[0, 0, 0], [0.08, 0.25, 0.08], '#4a8c4a'], [[0, 0.25, 0], [0.22, 0.16, 0.22], pick(random, petals)]]
const grass = () => [[[0, 0, 0], [0.12, 0.34, 0.12], '#5f9a48'], [[0.16, 0, 0.1], [0.12, 0.22, 0.12], '#93c974']]
const reed = () => [[[0, 0, 0], [0.1, 0.9, 0.1], '#5f9a48'], [[0, 0.8, 0], [0.16, 0.35, 0.16], '#7a4c26'], [[0.25, 0, 0.1], [0.1, 0.6, 0.1], '#6da347']]
const lily = () => [[[0, 0.02, 0], [0.5, 0.05, 0.5], '#4a8c4a'], [[0.05, 0.07, 0], [0.18, 0.12, 0.18], '#f59ac0']]

// Moves a model to its spot
const at = (parts, x, z, scale = 1) => parts.map(([[px, py, pz], [w, h, d], color]) => [[x + px * scale, py * scale, z + pz * scale], [w * scale, h * scale, d * scale], color])

// ---------- Growing it ----------

const anywhere = (random) => [between(random, ground.left, ground.right), between(random, ground.top, ground.bottom)]

// Tries random spots until there are enough. `fits` says whether a spot is good
function scatter(random, count, fits) {
  const spots = []
  for (let tries = 0; tries < count * 40 && spots.length < count; tries++) {
    const [x, z] = anywhere(random)
    if (fits(x, z)) spots.push({ x, z })
  }
  return spots
}

function growNature(random) {
  const wild = { ponds: [], shift: random() * 9 }
  const taken = []
  const hasRoom = (x, z, room) => taken.every((other) => Math.hypot(other.x - x, other.z - z) > room + other.room)
  const take = (spots, room) => spots.forEach((spot) => taken.push({ ...spot, room }))
  const big = []
  const small = []

  scatter(random, 3, (x, z) => {
    const pond = { x, z, wide: between(random, 3, 4.5), deep: between(random, 2.5, 3.5) }
    if (!isWild(x, z, 4.5) || !hasRoom(x, z, 12)) return false
    wild.ponds.push(pond)
    taken.push({ x, z, room: 5 })
    return true
  })

  // Trees stand closer together in some places, so there are woods and clearings
  const woods = (x, z) => Math.sin(x * 0.17 + wild.shift) + Math.sin(z * 0.15 - wild.shift * 2) > 0.1
  scatter(random, 210, (x, z) => {
    const scale = between(random, 0.75, 1.35)
    if (!isWild(x, z, 1.4 * scale) || !hasRoom(x, z, 0.9 * scale) || (!woods(x, z) && random() < 0.8)) return false
    const kind = pick(random, ['round', 'round', 'pine', 'pine', 'birch', 'tall', random() < 0.4 ? 'stump' : 'round'])
    big.push(...at(trees[kind](random), x, z, scale))
    taken.push({ x, z, room: 0.9 * scale })
    return true
  })
  for (const [make, count] of [[bush, 70], [rock, 40]]) {
    const spots = scatter(random, count, (x, z) => isWild(x, z, 0.8) && hasRoom(x, z, 0.6))
    take(spots, 0.6)
    for (const { x, z } of spots) big.push(...at(make(random), x, z, between(random, 0.6, 1.2)))
  }

  // Only grass and flowers grow inside the village too, where nobody builds or walks
  const isMeadow = (x, z) => {
    const onPlot = z < 5 && z > -49 && Math.abs(x) < 22.5 && Math.abs(((z + 60.5) % 11) - 5.5) < 4.5
    const inDungeon = Math.abs(x + 15) < 5 && Math.abs(z - 13) < 4
    return !onPlot && !inDungeon && pathDepth(x, z) < -0.4 && toVillage(x, z) < reach && pondDepth(wild.ponds, x, z) < -0.15
  }
  for (const { x, z } of scatter(random, 1100, isMeadow)) small.push(...at(random() < 0.3 ? flower(random) : grass(), x, z))
  for (const { x, z, wide, deep } of wild.ponds) {
    for (let i = 0; i < 9; i++) {
      const angle = random() * Math.PI * 2
      small.push(...at(reed(), x + Math.cos(angle) * wide, z + Math.sin(angle) * deep))
    }
    for (let i = 0; i < 3; i++) small.push(...at(lily(), x + between(random, -0.5, 0.5) * wide, z + between(random, -0.5, 0.5) * deep))
  }
  return { ...wild, big, small, hasRoom }
}

// Neighbours are drawn together. A piece of land the camera cannot see is skipped as a whole
const pieceSize = 25
function drawInPieces(parent, parts, castShadow) {
  const pieces = new Map()
  for (const part of parts) {
    const key = `${Math.floor(part[0][0] / pieceSize)}/${Math.floor(part[0][2] / pieceSize)}`
    if (!pieces.has(key)) pieces.set(key, [])
    pieces.get(key).push(part)
  }
  for (const piece of pieces.values()) draw(parent, piece).castShadow = castShadow
}

// ---------- Animals ----------

// All of them look toward +z
const legs = (x, z, height, color) => [[-x, z], [x, z], [-x, -z], [x, -z]].map(([px, pz]) => [[px, 0, pz], [0.16, height, 0.16], color])
const animals = {
  sheep: { speed: 0.7, parts: () => [...legs(0.25, 0.35, 0.35, '#3a3440'), [[0, 0.3, 0], [0.9, 0.7, 1.2], '#f4f1e6'], [[0, 0.95, -0.1], [0.7, 0.15, 0.9], '#ffffff'], [[0, 0.65, 0.75], [0.45, 0.45, 0.4], '#3a3440']] },
  cow: { speed: 0.5, parts: (random) => {
    const spots = pick(random, ['#3a3440', '#8d5a2f'])
    return [...legs(0.35, 0.55, 0.5, '#f4f1e6'), [[0, 0.45, 0], [1.1, 0.85, 1.7], '#f4f1e6'], [[0.2, 0.7, -0.3], [0.8, 0.64, 0.7], spots], [[0, 0.9, 1.05], [0.6, 0.6, 0.55], spots], [[0, 0.9, 1.35], [0.5, 0.28, 0.12], '#f0b8b0'], [[0, 1.45, 1], [0.9, 0.12, 0.12], '#ece0c0']]
  } },
  rabbit: { speed: 1.6, hop: 0.35, parts: (random) => {
    const fur = pick(random, ['#b9a083', '#ece8dc', '#8a7a6a'])
    return [[[0, 0, 0], [0.4, 0.4, 0.6], fur], [[0, 0.3, 0.35], [0.34, 0.34, 0.34], fur], [[-0.1, 0.62, 0.3], [0.1, 0.38, 0.1], fur], [[0.1, 0.62, 0.3], [0.1, 0.38, 0.1], fur], [[0, 0.15, -0.35], [0.18, 0.18, 0.14], '#ffffff']]
  } },
  fox: { speed: 1.3, parts: () => [...legs(0.15, 0.3, 0.3, '#3a2a20'), [[0, 0.28, 0], [0.45, 0.42, 1], '#d9702e'], [[0, 0.45, 0.62], [0.45, 0.4, 0.4], '#d9702e'], [[0, 0.45, 0.88], [0.2, 0.18, 0.2], '#f4f1e6'], [[-0.15, 0.85, 0.6], [0.12, 0.18, 0.1], '#3a2a20'], [[0.15, 0.85, 0.6], [0.12, 0.18, 0.1], '#3a2a20'], [[0, 0.4, -0.7], [0.26, 0.26, 0.5], '#d9702e'], [[0, 0.4, -1], [0.22, 0.22, 0.2], '#f4f1e6']] },
  duck: { speed: 0.6, swims: true, parts: (random) => [[[0, 0, 0], [0.45, 0.32, 0.7], pick(random, ['#f4f1e6', '#8a6a4a'])], [[0, 0.25, 0.3], [0.28, 0.4, 0.28], pick(random, ['#f4f1e6', '#2f7d5a'])], [[0, 0.38, 0.5], [0.2, 0.1, 0.18], '#f0a030']] }
}
const herds = [['sheep', 4], ['sheep', 4], ['cow', 3], ['rabbit', 4], ['rabbit', 3], ['fox', 1], ['fox', 1], ['duck', 3], ['duck', 2]]

// Animals of one kind live together. Each one strolls around the middle of its herd
function addAnimals(parent, random, { ponds, hasRoom }) {
  const all = []
  for (const [kind, count] of herds) {
    const { speed, hop = 0.05, swims, parts } = animals[kind]
    const middle = swims ? pick(random, ponds) : scatter(random, 1, (x, z) => isWild(x, z, 2) && hasRoom(x, z, 1.5))[0]
    if (!middle) continue
    const fits = swims
      ? (x, z) => pondDepth([middle], x, z) > 0.3
      : (x, z) => isWild(x, z, 0.5) && hasRoom(x, z, 0.8)
    const nearby = () => {
      const x = middle.x + between(random, -5, 5)
      const z = middle.z + between(random, -5, 5)
      return fits(x, z) ? { x, z } : null
    }
    for (let i = 0; i < count; i++) {
      const spot = Array.from({ length: 30 }, nearby).find(Boolean)
      if (!spot) continue
      const body = new THREE.Group()
      body.position.set(spot.x, 0, spot.z)
      body.rotation.y = random() * Math.PI * 2
      draw(body, parts(random))
      parent.add(body)
      all.push({ body, speed, hop, fits, nearby, goal: null, rest: random() * 6, time: 0 })
    }
  }
  return all
}

// It only sets off if the whole way is free, so it never walks through a tree or into the village
function chooseGoal({ body, fits, nearby }) {
  const goal = nearby()
  const { x, z } = body.position
  const isFree = goal && [0.2, 0.4, 0.6, 0.8].every((part) => fits(x + (goal.x - x) * part, z + (goal.z - z) * part))
  return isFree ? goal : null
}

function moveAnimal(animal, seconds) {
  const { body, speed, hop, goal } = animal
  if (!goal) {
    animal.rest -= seconds
    if (animal.rest > 0) return
    animal.goal = chooseGoal(animal)
    animal.rest = animal.goal ? 2 + Math.random() * 6 : 0.5
    return
  }
  const dx = goal.x - body.position.x
  const dz = goal.z - body.position.z
  const left = Math.hypot(dx, dz)
  const step = Math.min(left, speed * seconds)
  animal.time += seconds
  body.rotation.y = Math.atan2(dx, dz)
  body.position.x += dx / (left || 1) * step
  body.position.z += dz / (left || 1) * step
  body.position.y = Math.abs(Math.sin(animal.time * 8)) * hop
  if (step < left) return
  body.position.y = 0
  animal.goal = null
}

// ---------- The village itself ----------

// The directory agents search
function boardParts() {
  const parts = [[[-2.2, 0, 9], [0.2, 2.4, 0.2], '#6b4526'], [[2.2, 0, 9], [0.2, 2.4, 0.2], '#6b4526'], [[0, 0.9, 9], [4.8, 1.5, 0.2], '#8d5a2f'], [[0, 2.4, 9], [5.2, 0.2, 0.8], '#b5482f'], [[0, 2.6, 9], [5.2, 0.18, 0.4], '#c65a3e']]
  const pins = ['#d43c3c', '#3f6fd1', '#ffc53d', '#2fa39a']
  pins.forEach((pin, i) => parts.push([[-1.6 + i * 1.05, 1.15 + (i % 2) * 0.12, 9.12], [0.7, 0.85, 0.04], '#f3e3bd'], [[-1.6 + i * 1.05, 1.85, 9.16], [0.14, 0.14, 0.04], pin]))
  return parts
}

const torch = (x, y, z) => [[[x, y, z], [0.14, 0.5, 0.14], '#5b3a21'], [[x, y + 0.5, z], [0.3, 0.3, 0.3], '#ff9a3d'], [[x, y + 0.75, z], [0.16, 0.2, 0.16], '#ffe28a']]
const lamp = ([x, z]) => [[[x, 0, z], [0.16, 1.7, 0.16], '#3a3f55'], [[x, 1.7, z], [0.4, 0.4, 0.4], '#ffe28a'], [[x, 2.1, z], [0.5, 0.12, 0.5], '#3a3f55']]

function gateParts() {
  const parts = [[[16, 3.6, 13.5], [1, 0.9, 5], '#83869a'], [[16, 4.5, 13.5], [1.3, 0.2, 5], '#b3b6c2']]
  for (const z of [10, 17]) {
    parts.push([[16, 0, z], [2.3, 0.5, 2.3], '#83869a'], [[16, 0.5, z], [2, 3.9, 2], '#9a9daa'], [[16, 1.7, z], [2.04, 0.2, 2.04], '#8b8e9d'], [[16, 4.4, z], [2.4, 0.5, 2.4], '#b3b6c2'])
    for (const x of [15.2, 16.8]) for (const side of [-0.8, 0.8]) parts.push([[x, 4.9, z + side], [0.6, 0.5, 0.6], '#b3b6c2'])
    parts.push([[17.05, 2.1, z], [0.08, 1.9, 0.9], '#d43c3c'], [[17.1, 2.8, z], [0.08, 0.5, 0.5], '#ffc53d'], ...torch(15.6, 2, z + 1.1))
  }
  // Low walls, so the gate is part of something
  for (const z of [7.4, 19.6]) parts.push([[16, 0, z], [1, 1.5, 3.2], '#9a9daa'], [[16, 1.5, z - 1], [1, 0.4, 0.7], '#b3b6c2'], [[16, 1.5, z + 0.9], [1, 0.4, 0.7], '#b3b6c2'])
  return parts
}

// The dungeon. The two sides you look through have bars instead of walls, so prisoners can be seen
function dungeonParts() {
  const { x, z } = places.dungeon
  const stone = ['#5a5d70', '#525568', '#636679']
  const iron = '#23242e'
  const parts = [[[0, 0, 0], [10, 0.2, 7], '#3b3d4a']]
  const shade = (i, j) => stone[Math.floor(noise(i * 3 + 1, j * 5 + 2) * 3)]

  // Floor tiles, some of them darker
  for (let i = 0; i < 8; i++) for (let j = 0; j < 5; j++) parts.push([[-3.85 + i * 1.1, 0.2, -2.3 + j * 1.1], [1.02, 0.05, 1.02], noise(i, j) > 0.7 ? '#4a4c5a' : '#565869'])

  // Brick walls at the back and on the left
  for (let row = 0; row < 5; row++) {
    for (let i = 0; i < 6; i++) parts.push([[-3.75 + i * 1.5 + (row % 2) * 0.35, 0.2 + row * 0.62, -3], [1.44, 0.58, 0.6], shade(i, row)])
    for (let i = 0; i < 4; i++) parts.push([[-4.5, 0.2 + row * 0.62, -2 + i * 1.5 - (row % 2) * 0.35], [0.6, 0.58, 1.44], shade(i, row + 7)])
  }
  parts.push([[0, 0.2, -3.05], [9, 3.1, 0.4], '#343643'], [[-4.55, 0.2, 0], [0.4, 3.1, 6], '#343643'])
  for (let i = 0; i < 6; i++) parts.push([[-3.4 + i * 1.4, 3.3, -3], [0.75, 0.5, 0.65], '#6d7084'])
  for (let i = 0; i < 4; i++) parts.push([[-4.5, 3.3, -1.7 + i * 1.4], [0.65, 0.5, 0.75], '#6d7084'])

  // Corner towers with a pointed roof and one lit window
  for (const [side, back, tall] of [[-4.5, -3, 5.4], [4.5, -3, 4.4]]) {
    parts.push([[side, 0, back], [2.1, 0.5, 2.1], '#454758'], [[side, 0.5, back], [1.8, tall - 0.5, 1.8], '#5a5d70'], [[side, tall * 0.55, back], [1.86, 0.18, 1.86], '#6d7084'], [[side, tall, back], [2.2, 0.35, 2.2], '#6d7084'])
    for (let i = 0; i < 4; i++) parts.push([[side, tall + 0.35 + i * 0.45, back], [1.9 - i * 0.5, 0.45, 1.9 - i * 0.5], i % 2 ? '#3a2b4d' : '#46345c'])
    parts.push([[side + 0.2, tall - 1.3, back + 0.92], [0.4, 0.7, 0.06], '#ffb347'], [[side + 0.92, tall - 1.3, back + 0.2], [0.06, 0.7, 0.4], '#ffb347'])
  }

  // Bars at the front, and on the right next to the gate
  const bar = (at, across) => parts.push([at, [0.13, 2.1, 0.13], iron], [[at[0], 2.75, at[2]], [0.07, 0.3, 0.07], '#6d7084'], [[at[0], 0.2, at[2]], across, '#454758'])
  for (let i = 0; i < 13; i++) bar([-3.9 + i * 0.65, 0.6, 3], [0.65, 0.4, 0.5])
  for (let i = 0; i < 4; i++) bar([4.5, 0.6, -1.8 + i * 0.65], [0.5, 0.4, 0.65])
  for (const y of [1.1, 2.45]) parts.push([[0, y, 3], [8.6, 0.14, 0.18], iron], [[4.5, y, -0.8], [0.18, 0.14, 2.4], iron])
  for (const side of [-4.5, 4.5]) parts.push([[side, 0, 3], [1, 3, 1], '#5a5d70'], [[side, 3, 3], [1.25, 0.3, 1.25], '#6d7084'], ...torch(side, 3.3, 3))

  // The gate looks at the plaza. Its bars are pulled up, and a skull hangs above it
  for (const side of [0.35, 2.35]) parts.push([[4.6, 0, side], [0.8, 3, 0.5], '#6d7084'])
  parts.push([[4.6, 2.9, 1.35], [0.9, 0.8, 2.5], '#5a5d70'], [[4.6, 3.7, 1.35], [1.1, 0.22, 2.7], '#6d7084'])
  for (let i = 0; i < 4; i++) parts.push([[4.6, 2.2, 0.8 + i * 0.37], [0.12, 0.75, 0.12], iron])
  parts.push([[5.08, 3.05, 1.35], [0.1, 0.45, 0.6], '#efe9d8'], [[5.08, 2.92, 1.35], [0.1, 0.16, 0.36], '#efe9d8'])
  for (const eye of [1.2, 1.5]) parts.push([[5.14, 3.18, eye], [0.04, 0.16, 0.14], iron])

  // Straw beds, a bucket, and chains on the back wall
  for (const bed of [-2.9, 0.2]) parts.push([[bed, 0.25, -2.1], [1.7, 0.18, 0.9], '#c9a24e'], [[bed + 0.15, 0.4, -2.05], [1.2, 0.1, 0.65], '#dcb964'], [[bed - 0.6, 0.42, -2.1], [0.4, 0.14, 0.6], '#b7a78a'])
  parts.push([[2.3, 0.25, -2.2], [0.5, 0.5, 0.5], '#8d5a2f'], [[2.3, 0.45, -2.2], [0.55, 0.1, 0.55], '#4b4d5c'])
  for (const chain of [-1.5, -1, 1.6, 2.1]) {
    for (let link = 0; link < 4; link++) parts.push([[chain, 2.35 - link * 0.22, -2.62], [link % 2 ? 0.07 : 0.16, 0.18, 0.08], '#a3a7b8'])
    parts.push([[chain, 1.42, -2.6], [0.28, 0.2, 0.14], '#a3a7b8'])
  }

  // Moss, so it looks old
  for (const [mx, my, mz, w, d] of [[-2.4, 0.2, 3.3, 0.9, 0.2], [2.8, 0.2, 3.3, 0.6, 0.2], [-3.9, 0.25, 2.2, 0.5, 0.6], [1.2, 3.3, -2.72, 0.8, 0.14]]) parts.push([[mx, my, mz], [w, 0.14, d], '#5d8a4c'])
  return parts.map(([[a, y, b], size, color]) => [[x + a, y, z + b], size, color])
}

// Lamps and torches glow in the dark: a bright box around the flame and a pool of light on the ground
function makeGlow(parent, flames) {
  const size = 24
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size })
  const ctx = canvas.getContext('2d')
  for (let x = 0; x < size; x++) for (let y = 0; y < size; y++) {
    const near = Math.max(0, 1 - Math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5) / (size / 2))
    // Four steps of light, so it looks like pixels too
    ctx.fillStyle = `rgba(255, 176, 84, ${Math.ceil(near * 4) / 4 * near * 0.6})`
    ctx.fillRect(x, y, 1, 1)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.magFilter = texture.minFilter = THREE.NearestFilter
  texture.colorSpace = THREE.SRGBColorSpace
  const pool = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
  const flame = new THREE.MeshBasicMaterial({ color: '#ffd98a', transparent: true })
  const glow = new THREE.Group()
  for (const { x, y, z, floor = 0.06, wide = 9 } of flames) {
    const light = new THREE.Mesh(new THREE.PlaneGeometry(wide, wide), pool)
    light.position.set(x, floor, z)
    light.rotation.x = -Math.PI / 2
    const fire = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.44, 0.44), flame)
    fire.position.set(x, y, z)
    glow.add(light, fire)
  }
  parent.add(glow)
  return (amount) => {
    pool.opacity = flame.opacity = amount
    glow.visible = amount > 0
  }
}

// Builds the whole land. Call update(seconds) for every picture, so the animals move
export function makeLand(scene) {
  const seed = new URLSearchParams(location.search).get('seed') ?? String(Math.floor(Math.random() * 100000))
  console.info(`This land is ?seed=${seed}`)
  const random = randomFrom(seed)
  const land = new THREE.Group()
  const lamps = [[-2, 5], [2, -5.5], [-2, -16.5], [2, -27.5], [-2, -38.5], [3.2, 22], [3.2, 30]]
  const nature = growNature(random)
  land.add(makeGround(nature))
  // Small plants cast no shadow, which keeps the picture calm and fast
  drawInPieces(land, nature.small, false)
  drawInPieces(land, nature.big, true)
  drawInPieces(land, [...lamps.flatMap(lamp), ...boardParts(), ...gateParts(), ...dungeonParts()], true)
  const { x, z } = places.dungeon
  const setLamps = makeGlow(land, [
    ...lamps.map(([lampX, lampZ]) => ({ x: lampX, y: 1.9, z: lampZ })),
    ...[11.1, 18.1].map((torchZ) => ({ x: 15.6, y: 2.65, z: torchZ, wide: 7 })),
    ...[-4.5, 4.5].map((side) => ({ x: x + side, y: 3.95, z: z + 3, floor: 0.3, wide: 8 }))
  ])
  const herd = addAnimals(land, random, nature)
  scene.add(land)

  // Animals stand still for people who asked their computer for less motion
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  return { setLamps, update: (seconds) => calm.matches || herd.forEach((animal) => moveAnimal(animal, seconds)) }
}
