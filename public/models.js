import * as THREE from 'three'
import { accessories, chooser, hats, lookOf, outfits, skins } from './looks.js'

export { isLook, lookOf, lookOptions, outfitOf } from './looks.js'
export { makeLand, places } from './land.js'

// ---------- The basics ----------

// Everything in the kingdom is made of plain boxes, so no model files are needed
const cube = new THREE.BoxGeometry(1, 1, 1)
const solid = new THREE.MeshLambertMaterial()
const seeThrough = new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.16, depthWrite: false })
const materials = new Map()

function paint(color) {
  if (!materials.has(color)) materials.set(color, new THREE.MeshLambertMaterial({ color }))
  return materials.get(color)
}

// One loose box. Position is the middle of the box's bottom face
export function box(parent, [x, y, z], [w, h, d], color) {
  const mesh = new THREE.Mesh(cube, typeof color === 'string' ? paint(color) : color)
  mesh.scale.set(w, h, d)
  mesh.position.set(x, y + h / 2, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

// Puts one box of a drawn model in its place
const helper = new THREE.Object3D()
function place(mesh, i, [x, y, z], [w, h, d], turn = 0) {
  helper.position.set(x, y + h / 2, z)
  helper.scale.set(w, h, d)
  helper.rotation.x = turn
  helper.updateMatrix()
  mesh.setMatrixAt(i, helper.matrix)
}

// A model is a list of [position, size, color]. The whole list is sent to the graphics card in one go
export function draw(parent, parts) {
  const mesh = new THREE.InstancedMesh(cube, solid, parts.length)
  const color = new THREE.Color()
  parts.forEach(([position, size, shade], i) => {
    place(mesh, i, position, size)
    mesh.setColorAt(i, color.set(shade))
  })
  mesh.castShadow = mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

// Gives the memory back as soon as the model leaves the scene
function freeWhenRemoved(group) {
  group.addEventListener('removed', () => group.traverse((part) => part.isInstancedMesh && part.dispose()))
  return group
}

// ---------- People ----------

export function makePerson(agent) {
  const body = freeWhenRemoved(new THREE.Group())
  const look = lookOf(agent)
  const { color, accent, hair } = outfits[look.outfit]
  const skin = skins[look.skin].color
  const eyes = agent.bad ? '#ff3b3b' : '#1c1c28'
  // The legs are loose boxes because they swing while walking
  const legs = [-0.17, 0.17].map((x) => box(body, [x, 0, 0], [0.24, 0.45, 0.28], '#33384d'))
  draw(body, [
    [[0, 0.45, 0], [0.7, 0.65, 0.4], color],
    [[-0.45, 0.6, 0], [0.2, 0.48, 0.28], color],
    [[0.45, 0.6, 0], [0.2, 0.48, 0.28], color],
    [[-0.45, 0.46, 0], [0.18, 0.14, 0.26], skin],
    [[0.45, 0.46, 0], [0.18, 0.14, 0.26], skin],
    [[0, 1.1, 0], [0.62, 0.56, 0.56], skin],
    [[0, 1.56, 0], [0.68, 0.2, 0.62], hair],
    [[0, 1.3, -0.26], [0.68, 0.36, 0.12], hair],
    ...hats[look.hat].parts(accent, hair),
    ...accessories[look.accessory].parts(accent, hair),
    [[-0.15, 1.3, 0.29], [0.1, 0.13, 0.08], eyes],
    [[0.15, 1.3, 0.29], [0.1, 0.13, 0.08], eyes]
  ])
  return { body, legs }
}

// ---------- Job props ----------

const props = new Map([
  ['plan', [[[0.6, 0.35, 0.34], [0.6, 0.75, 0.06], '#f3e3bd'], [[0.6, 1.06, 0.34], [0.74, 0.14, 0.16], '#c9a56a'], [[0.6, 0.28, 0.34], [0.74, 0.14, 0.16], '#c9a56a'], [[0.6, 0.66, 0.38], [0.36, 0.1, 0.04], '#3f6fd1']]],
  ['code', [[[0.6, 0.4, 0.32], [0.12, 0.85, 0.12], '#7a4c26'], [[0.6, 1.2, 0.32], [0.26, 0.28, 0.62], '#6f7488']]],
  ['front-end', [[[0.6, 0.35, 0.32], [0.12, 0.8, 0.12], '#c98d4a'], [[0.6, 1.12, 0.32], [0.2, 0.12, 0.2], '#c3cad8'], [[0.6, 1.24, 0.32], [0.26, 0.32, 0.26], '#e5488d']]],
  ['test', [[[0.6, 0.4, 0.32], [0.12, 0.5, 0.12], '#7a4c26'], [[0.6, 0.88, 0.32], [0.56, 0.56, 0.12], '#4b4d5c'], [[0.6, 0.98, 0.34], [0.36, 0.36, 0.14], '#b9ecff']]]
])
const toolbox = [[[0.75, 0, 0.35], [0.7, 0.36, 0.4], '#d43c3c'], [[0.75, 0.36, 0.35], [0.4, 0.14, 0.1], '#c3cad8']]

// What an agent holds during a job. Use it as body.add(makeProp('code')). A job without its own prop gets a toolbox
export function makeProp(job) {
  const prop = freeWhenRemoved(new THREE.Group())
  draw(prop, props.get(job) ?? toolbox)
  return prop
}

// ---------- Buildings ----------

const sizes = {
  hut: { w: 5, d: 4, rows: 3 },
  hall: { w: 7, d: 5, rows: 4 },
  // The parts of a castle
  keep: { w: 7, d: 5, rows: 7, roof: 'castle' },
  wing: { w: 5, d: 4, rows: 4, roof: 'long' },
  tower: { w: 3, d: 3, rows: 8, roof: 'pointed' },
  gatehouse: { w: 5, d: 3, rows: 3, roof: 'castle' }
}
const roofColors = [['#b5482f', '#c65a3e'], ['#3f6fd1', '#5583de'], ['#3f7f5f', '#4f9470'], ['#8a4fa8', '#9c62ba'], ['#c08a2b', '#d19c3d'], ['#4a5068', '#5b627c']]
const wallColors = [
  { main: '#e6d3ad', other: '#dcc598', corner: '#7a5232' },
  { main: '#f1ede2', other: '#e4dfd1', corner: '#4f6a8f' },
  { main: '#c9785a', other: '#bb6a4d', corner: '#ecdcc0' },
  { main: '#b4b7c1', other: '#a6a9b5', corner: '#777b8b' },
  { main: '#eec1a4', other: '#e4b393', corner: '#8d4a3a' }
]
const doorColors = ['#8d5a2f', '#2f62c9', '#b23a3a', '#2f7d5a', '#e0a92e']
const flagColors = ['#ffc53d', '#e5488d', '#f4f1e6', '#d43c3c', '#6cc3ea']
const glass = '#9fdcf5'

// A pile of flat boxes that get smaller. Which sides get smaller decides the shape of the roof
function pile(w, d, y, [dark, light], stepX, stepZ, height) {
  const parts = []
  for (let i = 0; w - i * stepX > 0.3 && d - i * stepZ > 0.3; i++) {
    parts.push([[0, y + i * height, 0], [w - i * stepX, height, d - i * stepZ], i % 2 ? light : dark])
  }
  return parts
}

// A floor with blocks along the edge
function battlements(w, d, y, wall, block) {
  const parts = [[[0, y, 0], [w + 0.5, 0.3, d + 0.5], wall]]
  for (let x = -w / 2; x <= w / 2; x++) for (const z of [-d / 2, d / 2]) parts.push([[x, y + 0.3, z], [0.55, 0.55, 0.45], block])
  for (let z = -d / 2 + 1; z < d / 2; z++) for (const x of [-w / 2, w / 2]) parts.push([[x, y + 0.3, z], [0.45, 0.55, 0.55], block])
  return parts
}

const roofs = {
  long: (w, d, y, colors) => pile(w + 0.9, d + 1, y, colors, 0, 2, 0.45),
  front: (w, d, y, colors) => pile(w + 1, d + 0.9, y, colors, 2, 0, 0.45),
  pointed: (w, d, y, colors) => pile(w + 0.9, d + 0.9, y, colors, 1.3, 1.3, 0.5),
  round: (w, d, y, colors) => [[[0, y, 0], [w + 0.9, 0.6, d + 0.9], colors[0]], [[0, y + 0.6, 0], [w, 0.5, d], colors[1]], [[0, y + 1.1, 0], [w - 1.6, 0.35, d - 1.6], colors[0]]],
  garden: (w, d, y, colors) => [...battlements(w, d, y, colors[0], colors[1]), [[-w / 4, y + 0.3, 0], [w / 3, 0.45, d / 2], '#4a8c4a'], [[w / 4, y + 0.3, 0], [w / 4, 0.3, d / 2.5], '#e5a0c0']],
  castle: (w, d, y, colors, walls) => [...battlements(w, d, y, walls.other, walls.corner), ...pile(w - 1.8, d - 1.8, y + 0.3, colors, 0.9, 0.9, 0.4)]
}

// Something small next to the front door
const porches = [
  // Flower beds
  (w, d) => [-1, 1].flatMap((side) => [[[side * w * 0.33, 0.3, d / 2 + 0.2], [w * 0.28, 0.22, 0.34], '#4a8c4a'], [[side * w * 0.27, 0.5, d / 2 + 0.22], [0.2, 0.2, 0.2], '#ff7aa8'], [[side * w * 0.39, 0.5, d / 2 + 0.22], [0.2, 0.2, 0.2], '#ffe28a']]),
  // A striped sun roof
  (w, d, color) => [-0.8, -0.4, 0, 0.4, 0.8].map((x, i) => [[x, 2.05, d / 2 + 0.35], [0.4, 0.14, 0.9], i % 2 ? '#f4f1e6' : color]),
  // Barrel and crate
  (w, d) => [[[w / 2 - 0.5, 0.3, d / 2 + 0.25], [0.5, 0.65, 0.45], '#8d5a2f'], [[w / 2 - 0.5, 0.5, d / 2 + 0.25], [0.54, 0.12, 0.49], '#4b4d5c'], [[-w / 2 + 0.5, 0.3, d / 2 + 0.25], [0.6, 0.45, 0.45], '#c98d4a']],
  // Two lamps
  (w, d) => [-0.8, 0.8].flatMap((x) => [[[x, 1.35, d / 2 + 0.1], [0.12, 0.12, 0.3], '#3a3f55'], [[x, 1.42, d / 2 + 0.28], [0.26, 0.34, 0.26], '#ffe28a']])
]

function planParts(w, d) {
  const parts = [[[0, 0.02, 0], [w + 1.4, 0.04, d + 1.4], '#2f62c9']]
  for (let x = -w / 2; x <= w / 2; x++) parts.push([[x, 0.06, 0], [0.07, 0.02, d], '#bcd3ff'])
  for (let z = -d / 2; z <= d / 2; z++) parts.push([[0, 0.06, z], [w, 0.02, 0.07], '#bcd3ff'])
  return parts
}

// Row by row from the ground up, so showing the first few bricks looks like building
function brickParts(w, d, rows, colors) {
  const parts = []
  for (let row = 0; row < rows; row++) for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) {
    const front = z === d - 1
    const alongX = front || z === 0
    const alongZ = x === 0 || x === w - 1
    const door = front && x === Math.floor(w / 2) && row < 2
    if (door || (!alongX && !alongZ)) continue
    const window = row % 3 === 1 && ((front && (x === 1 || x === w - 2)) || (x === w - 1 && z === Math.floor(d / 2)))
    const color = window ? glass : alongX && alongZ ? colors.corner : (x + z + row) % 3 ? colors.main : colors.other
    // Thin walls leave room to see the interior
    const nudgeX = alongX ? 0 : x ? 0.3 : -0.3
    const nudgeZ = alongX ? (z ? 0.3 : -0.3) : 0
    parts.push([[x - w / 2 + 0.5 + nudgeX, 0.35 + row * 0.8, z - d / 2 + 0.5 + nudgeZ], alongX ? [1, 0.8, 0.4] : [0.4, 0.8, 1], color])
  }
  return parts
}

function interiorParts(w, d) {
  const parts = [[[0, 0.36, 0], [w - 1.6, 0.04, d - 1.6], '#c4463f'], [[-w / 2 + 1, 0.36, -0.3], [0.9, 0.7, 1.1], '#8d5a2f'], [[-w / 2 + 1, 1.06, -0.3], [0.45, 0.35, 0.45], '#ffe28a']]
  if (w > 3) parts.push([[w / 2 - 1.3, 0.36, -d / 2 + 0.7], [1.2, 1.5, 0.5], '#6c4424'], [[w / 2 - 1.3, 1, -d / 2 + 0.98], [1, 0.3, 0.1], '#2fa39a'], [[0.4, 0.36, 0.3], [0.6, 0.5, 0.6], '#3f6fd1'])
  return parts
}

// Flag, door, shutters and porch: what a building only gets when it is finished
function trimParts(w, d, top, bricks, choose) {
  const doorColor = choose(doorColors)
  const flag = choose(flagColors)
  const parts = [
    [[0, top, 0], [0.12, 1.5, 0.12], '#5b3a21'], [[0.5, top + 0.8, 0], [0.9, 0.6, 0.08], flag], [[1.05, top + 0.95, 0], [0.3, 0.3, 0.08], flag],
    [[0, 0.35, d / 2 - 0.2], [0.96, 1.55, 0.2], doorColor], [[0.28, 1, d / 2 - 0.06], [0.12, 0.12, 0.08], '#ffc53d'],
    ...choose(porches)(w, d, doorColor)
  ]
  for (const [[x, y, z], , color] of bricks) {
    if (color !== glass || z < d / 2 - 0.3) continue
    parts.push([[x, y - 0.1, d / 2 + 0.08], [1.1, 0.12, 0.24], '#f4f1e6'])
    for (const side of [-0.6, 0.6]) parts.push([[x + side, y, d / 2 + 0.04], [0.2, 0.8, 0.1], doorColor])
  }
  return parts
}

// A building made of the same three parts as a project. Each part is shown or hidden on its own.
// The seed is the project's id: it chooses the colors and the roof
export class Building {
  constructor(size, seed) {
    const { w, d, rows, roof } = sizes[size]
    const choose = chooser(seed)
    const roofPaint = choose(roofColors)
    const walls = choose(wallColors)
    const shape = roof ?? choose(['long', 'front', 'pointed', 'round', 'garden'])
    this.size = size
    this.width = w
    this.depth = d
    this.group = freeWhenRemoved(new THREE.Group())
    this.falling = []
    this.wallTarget = 0
    this.wallsShown = 0

    this.plan = draw(this.group, planParts(w, d))
    this.foundation = draw(this.group, [
      [[0, 0, 0], [w + 0.8, 0.3, d + 0.8], '#8d8f98'], [[0, 0.3, 0], [w, 0.05, d], '#b98d5b'], [[0, 0, d / 2 + 0.75], [1.4, 0.16, 0.7], '#a2a4ad']
    ])
    const bricks = brickParts(w, d, rows, walls)
    this.bricks = bricks.map(([position, size], i) => ({ i, position, size, drop: 0, turn: 0, speed: 0 }))
    this.walls = draw(this.group, bricks)
    this.walls.count = 0
    this.walls.frustumCulled = false

    const roofParts = roofs[shape](w, d, 0.35 + rows * 0.8, roofPaint, walls)
    const top = Math.max(...roofParts.map(([position, size]) => position[1] + size[1]))
    if (!roof && choose([true, true, false])) roofParts.push([[-w / 4, 2.9, -d / 4], [0.7, top - 2.6, 0.7], '#96543f'], [[-w / 4, top + 0.3, -d / 4], [0.86, 0.18, 0.86], '#5d6072'])
    this.roof = draw(this.group, roofParts)
    this.roof.material = seeThrough
    this.roof.castShadow = false
    this.trim = draw(this.group, trimParts(w, d, top, bricks, choose))
    this.interior = draw(this.group, interiorParts(w, d))
    this.foundation.visible = this.roof.visible = this.trim.visible = this.interior.visible = false
  }

  // Everything above the ground falls. The roof goes first, so the walls can be seen falling
  tearDown() {
    this.roof.visible = this.trim.visible = this.interior.visible = false
    this.wallTarget = 0
    this.dropWalls(0)
  }

  layFoundation() {
    this.foundation.visible = true
  }

  // While work is going on the walls creep up, but they are only full once the guard has passed them
  setWalls(partState, instant) {
    this.wallTarget = { working: 0.7, passed: 1, failed: 0.33 }[partState] * this.bricks.length
    this.roof.visible = partState === 'passed'
    if (instant) this.showWalls(this.wallTarget)
    else if (partState === 'failed') this.dropWalls(this.wallTarget)
  }

  setInterior(partState) {
    this.interior.visible = partState !== 'failed'
  }

  finish() {
    this.plan.visible = false
    this.trim.visible = true
    this.roof.material = solid
    this.roof.castShadow = true
  }

  // Back to build mode, so you can look inside again while a change is made
  reopen() {
    this.plan.visible = true
    this.trim.visible = false
    this.roof.material = seeThrough
    this.roof.castShadow = false
  }

  showWalls(count) {
    this.wallsShown = count
    this.walls.count = Math.ceil(count)
  }

  // Every brick above the given number comes loose
  dropWalls(from) {
    this.falling = this.bricks.slice(Math.ceil(from), this.walls.count)
    for (const brick of this.falling) brick.speed = Math.random() * 3 - 1
    this.wallsShown = Math.min(from, this.wallsShown)
  }

  update(seconds) {
    if (this.falling.length) return this.moveFalling(seconds)
    const gap = this.wallTarget - this.wallsShown
    const speed = this.wallTarget === this.bricks.length ? 40 : 6
    if (gap) this.showWalls(this.wallsShown + Math.sign(gap) * Math.min(Math.abs(gap), seconds * speed))
  }

  moveFalling(seconds) {
    for (const brick of this.falling) {
      brick.speed += seconds * 14
      brick.drop += brick.speed * seconds
      brick.turn += seconds * 3
      this.placeBrick(brick)
    }
    // Once all are under the ground they go back to their place, hidden, ready for the next try
    if (this.falling.some((brick) => brick.position[1] - brick.drop > -1.5)) return
    for (const brick of this.falling) this.placeBrick(Object.assign(brick, { drop: 0, turn: 0 }))
    this.falling = []
    this.showWalls(this.wallsShown)
  }

  placeBrick({ i, position: [x, y, z], size, drop, turn }) {
    place(this.walls, i, [x, y - drop, z], size, turn)
    this.walls.instanceMatrix.needsUpdate = true
  }
}

// ---------- The castle, for big projects ----------

const castlePlan = [
  { part: 'walls', size: 'keep', x: 0, z: 0 }, { part: 'interior', size: 'wing', x: 6, z: 0.5 },
  { part: 'server', job: 'backend', size: 'wing', x: -6, z: 0.5 }, { part: 'server', job: 'backend', size: 'tower', x: -7, z: -4 },
  { part: 'package', job: 'deploy', size: 'gatehouse', x: 0, z: 5.5 }, { part: 'package', job: 'deploy', size: 'tower', x: 7, z: -4 }
]

// A project with extra jobs. It is used just like a Building, and every part raises its own wings:
// code the keep, page the right wing, server the left wing and tower, package the gatehouse and right tower
export class Castle {
  constructor(needs, seed) {
    this.size = 'castle'
    this.width = 18
    this.depth = 15
    this.group = freeWhenRemoved(new THREE.Group())
    this.plan = draw(this.group, [[[0, 0, 0.5], [19, 0.015, 15], '#28539f']])
    this.yard = draw(this.group, [[[0, 0, 0.5], [19, 0.12, 15], '#a9a594'], [[0, 0.12, 5.5], [2.4, 0.03, 5], '#d3c9a8']])
    this.yard.visible = false
    this.wings = castlePlan.filter(({ job }) => !job || needs.includes(job)).map(({ size, x, z, part }) => {
      const wing = Object.assign(new Building(size, seed), { part })
      wing.group.position.set(x, 0, z)
      this.group.add(wing.group)
      return wing
    })
  }

  get trim() {
    return this.wings[0].trim
  }

  layFoundation() {
    for (const wing of this.wings) wing.layFoundation()
  }

  raise(part, partState, instant) {
    for (const wing of this.wings) if (wing.part === part) wing.setWalls(partState, instant)
  }

  setWalls(partState, instant) {
    this.raise('walls', partState, instant)
  }

  setInterior(partState, instant) {
    this.wings[0].setInterior(partState)
    this.raise('interior', partState, instant)
  }

  finish() {
    this.plan.visible = false
    this.yard.visible = true
    for (const wing of this.wings) wing.finish()
  }

  reopen() {
    this.plan.visible = true
    this.yard.visible = false
    for (const wing of this.wings) wing.reopen()
  }

  tearDown() {
    for (const wing of this.wings) wing.tearDown()
  }

  update(seconds) {
    for (const wing of this.wings) wing.update(seconds)
  }
}

// ---------- Homes ----------

// An agent's Claude model decides which of these it lives in, so the model can be seen from far away
const homes = {
  haiku: { w: 5, d: 4, rows: 3, roof: 'long', colors: ['#a9803f', '#bd9450'], walls: { main: '#a8713f', other: '#99643a', corner: '#6b4526' } },
  sonnet: { w: 5, d: 4, rows: 6, roof: 'long', colors: ['#3f5f9e', '#5074b5'], walls: { main: '#c3c6cf', other: '#b1b5c0', corner: '#7f8494' } },
  opus: { w: 7, d: 4, rows: 6, roof: 'front', colors: ['#6b3fa0', '#7f52b5'], walls: { main: '#f1e6cf', other: '#e6d8bb', corner: '#a8843c' }, tower: true },
  // Not a home, but built the same way: pillars at the front and an open book above the door
  library: {
    w: 7, d: 5, rows: 4, roof: 'front', colors: ['#2f7d6b', '#3b9480'], walls: { main: '#e9dfc8', other: '#ddd0b3', corner: '#b59b6a' },
    extra: [
      ...[-3.3, -1.3, 1.3, 3.3].map((x) => [[x, 0.3, 3.3], [0.45, 3.2, 0.45], '#f4f1e6']), [[0, 3.5, 3.1], [7.4, 0.4, 1], '#b59b6a'],
      [[0, 4.1, 3.4], [2.7, 1.5, 0.2], '#8d3f3a'], [[-0.62, 4.2, 3.55], [1.15, 1.3, 0.16], '#fff8e6'], [[0.62, 4.2, 3.55], [1.15, 1.3, 0.16], '#fff8e6'],
      ...[-0.62, 0.62].flatMap((x) => [0.35, 0.65, 0.95].map((y) => [[x, 4.2 + y, 3.65], [0.8, 0.08, 0.04], '#6b5433']))
    ]
  }
}
const litWindow = new THREE.MeshBasicMaterial({ color: '#ffd76a' })
const darkWindow = new THREE.MeshLambertMaterial({ color: '#2b3350' })
// How many puffs one chimney has in the air at once
const puffs = 7

export class Home {
  // The door has the color of the agent's clothes
  constructor(model, doorColor) {
    const { w, d, rows, roof, colors, walls, tower, extra = [] } = homes[model]
    const top = 0.35 + rows * 0.8
    const bricks = brickParts(w, d, rows, walls)
    const roofParts = roofs[roof](w, d, top, colors, walls)
    const chimney = top + 2.2
    const parts = [
      [[0, 0, 0], [w + 0.8, 0.35, d + 0.8], '#8d8f98'], [[0, 0, d / 2 + 0.75], [1.4, 0.16, 0.7], '#a2a4ad'],
      ...bricks.filter(([, , color]) => color !== glass), ...roofParts, ...extra,
      [[-w / 4, top, -d / 4], [0.7, 2.2, 0.7], '#96543f'],
      [[0, 0.35, d / 2 - 0.1], [1.1, 1.6, 0.3], doorColor], [[0.32, 1, d / 2 + 0.08], [0.14, 0.14, 0.08], '#ffc53d']
    ]
    const windows = bricks.filter(([, , color]) => color === glass)
    if (tower) {
      const beside = (list) => list.map(([[x, y, z], size, color]) => [[x + w / 2 + 1.3, y, z + 0.4], size, color])
      const towerBricks = brickParts(3, 3, 12, walls)
      parts.push(...beside(towerBricks.filter(([, , color]) => color !== glass)), ...beside(roofs.pointed(3, 3, 9.95, colors)), ...beside([[[0, 0.35, 1.3], [1, 1.6, 0.4], walls.main]]))
      windows.push(...beside(towerBricks.filter(([, , color]) => color === glass)))
    }
    this.group = freeWhenRemoved(new THREE.Group())
    this.group.scale.setScalar(0.62)
    draw(this.group, parts)
    // Windows are drawn white, so their material alone decides whether the light is on
    this.windows = draw(this.group, windows.map(([position, size]) => [position, size, '#ffffff']))
    // Every puff has its own material, so each one can fade on its own
    this.smoke = Array.from({ length: puffs }, () => {
      const puff = box(this.group, [0, 0, 0], [1, 1, 1], new THREE.MeshLambertMaterial({ color: '#dfe3ec', transparent: true, depthWrite: false }))
      puff.castShadow = puff.receiveShadow = false
      return puff
    })
    this.group.addEventListener('removed', () => this.smoke.forEach((puff) => puff.material.dispose()))
    this.mouth = [-w / 4, chimney, -d / 4]
    // So the houses do not all puff at the same moment
    this.phase = Math.random() * 10
    this.height = (tower ? 11.8 : top + 2.6) * 0.62
    this.falling = false
    this.time = 0
    this.placeSmoke()
    this.setHome(true)
  }

  // Light and smoke mean the agent is inside
  setHome(inside) {
    this.windows.material = inside ? litWindow : darkWindow
    for (const puff of this.smoke) puff.visible = inside
  }

  tearDown() {
    this.falling = true
    this.setHome(false)
  }

  update(seconds) {
    if (this.falling) this.group.scale.y = Math.max(0.01, this.group.scale.y - seconds * 0.7)
    this.time += seconds
    this.placeSmoke()
  }

  // Small and thick at the mouth, then bigger, thinner and blown to one side
  placeSmoke() {
    const [x, y, z] = this.mouth
    this.smoke.forEach((puff, i) => {
      const age = (this.time * 0.22 + this.phase + i / puffs) % 1
      const sway = Math.sin(this.time * 1.3 + i * 2.4) * 0.28 * age
      const drift = age * age * 2.6
      puff.position.set(x + drift + sway, y + 0.15 + age * 3.4, z - drift * 0.6 + sway * 0.5)
      puff.scale.setScalar(0.4 + age * 0.85 + (i % 3) * 0.08)
      puff.rotation.set(age * (i % 2 ? 1.1 : -0.9), i + age * 1.4, 0)
      puff.material.opacity = Math.min(1, age * 9) * (1 - age) ** 1.2 * 0.85
    })
  }
}
