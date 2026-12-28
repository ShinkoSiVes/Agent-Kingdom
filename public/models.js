import * as THREE from 'three'
import { accessories, chooser, hats, lookOf, outfits, skins } from './looks.js'

export { isLook, lookOf, lookOptions, outfitOf } from './looks.js'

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
function draw(parent, parts) {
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
  opus: { w: 7, d: 4, rows: 6, roof: 'front', colors: ['#6b3fa0', '#7f52b5'], walls: { main: '#f1e6cf', other: '#e6d8bb', corner: '#a8843c' }, tower: true }
}
const litWindow = new THREE.MeshBasicMaterial({ color: '#ffd76a' })
const darkWindow = new THREE.MeshLambertMaterial({ color: '#2b3350' })

export class Home {
  // The door has the color of the agent's clothes
  constructor(model, doorColor) {
    const { w, d, rows, roof, colors, walls, tower } = homes[model]
    const top = 0.35 + rows * 0.8
    const bricks = brickParts(w, d, rows, walls)
    const roofParts = roofs[roof](w, d, top, colors, walls)
    const chimney = top + 2.2
    const parts = [
      [[0, 0, 0], [w + 0.8, 0.35, d + 0.8], '#8d8f98'], [[0, 0, d / 2 + 0.75], [1.4, 0.16, 0.7], '#a2a4ad'],
      ...bricks.filter(([, , color]) => color !== glass), ...roofParts,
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
    this.smoke = [0, 1, 2].map(() => box(this.group, [-w / 4, chimney, -d / 4], [0.5, 0.5, 0.5], '#e9ebf0'))
    this.chimney = chimney
    this.height = (tower ? 11.8 : top + 2.6) * 0.62
    this.falling = false
    this.time = 0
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
    this.smoke.forEach((puff, i) => {
      const age = (this.time * 0.35 + i / 3) % 1
      puff.position.y = this.chimney + 0.3 + age * 2.4
      puff.scale.setScalar(0.35 + age * 0.4)
    })
  }
}

// ---------- The land ----------

export const places = {
  plaza: { x: 0, z: 13 },
  guard: { x: 12.2, z: 17 },
  demolisher: { x: 5.6, z: 17.4 },
  gate: { x: 16, z: 13 },
  outside: { x: 25, z: 13 },
  dungeon: { x: -15, z: 13 }
}

// A fixed pattern, so the land looks the same on every visit
const noise = (x, y) => Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1

// How far a spot is inside the road, the lane or the plaza. Below zero is grass
function pathDepth(x, z) {
  const road = x > -14 ? 2 - Math.abs(z - 14) : -9
  const lane = z < 14 ? 1.5 - Math.abs(x) : -9
  return Math.max(road, lane, 6 - Math.hypot(x, z - 13))
}

function groundColor(x, z) {
  const speck = noise(x, z)
  const depth = pathDepth(x, z)
  if (depth > 0 && depth < 0.5) return speck > 0.4 ? '#b8965f' : '#a98a58'
  if (depth > 0) {
    const fromMiddle = Math.hypot(x, z - 13)
    if (Math.abs(fromMiddle - 4.6) < 0.3 || fromMiddle < 0.9) return '#c09a62'
    return speck > 0.95 ? '#b9b3a2' : speck > 0.5 ? '#d3b57f' : '#cbab74'
  }
  const meadow = Math.sin(x * 0.31 + z * 0.12) + Math.sin(z * 0.27 - x * 0.09) > 0.7
  const greens = meadow ? ['#86bd68', '#8dc26e', '#82b864'] : ['#7fb562', '#78ad5b', '#74a858']
  return speck > 0.97 ? '#659a4b' : greens[Math.floor(speck * 3)]
}

function makeGround() {
  const size = 96
  const canvas = Object.assign(document.createElement('canvas'), { width: size * 2, height: size * 2 })
  const ctx = canvas.getContext('2d')
  for (let x = 0; x < size * 2; x++) for (let y = 0; y < size * 2; y++) {
    ctx.fillStyle = groundColor(x / 2 - size / 2, y / 2 - size / 2)
    ctx.fillRect(x, y, 1, 1)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.magFilter = texture.minFilter = THREE.NearestFilter
  texture.colorSpace = THREE.SRGBColorSpace
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshLambertMaterial({ map: texture }))
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  return ground
}

// Grass, flowers and stones, only where nobody builds or walks
function meadowParts() {
  const parts = []
  for (let i = 0; i < 700; i++) {
    const x = noise(i, 1) * 90 - 45
    const z = noise(i, 2) * 90 - 45
    const onPlot = z < 5 && Math.abs(x) < 22.5 && Math.abs(((z + 60.5) % 11) - 5.5) < 4.5
    const inDungeon = Math.abs(x + 15) < 5 && Math.abs(z - 13) < 4
    if (onPlot || inDungeon || pathDepth(x, z) > -0.4) continue
    if (i % 9 === 0) parts.push([[x, 0, z], [0.5, 0.25, 0.4], '#a3a69c'])
    else if (i % 4 === 0) parts.push([[x, 0, z], [0.08, 0.25, 0.08], '#4a8c4a'], [[x, 0.25, z], [0.22, 0.16, 0.22], ['#f4f1e6', '#ffd95c', '#f59ac0'][i % 3]])
    else parts.push([[x, 0, z], [0.12, 0.34, 0.12], '#5f9a48'], [[x + 0.16, 0, z + 0.1], [0.12, 0.22, 0.12], '#93c974'])
  }
  return parts
}

const leaves = [['#3f7d43', '#4a8c4a'], ['#4a8c4a', '#58994f'], ['#d98aa6', '#eba6bd'], ['#2f6b4a', '#397a55']]

function treeParts([x, z], i) {
  const [dark, light] = leaves[i % leaves.length]
  const trunk = [[x, 0, z], [0.7, 1.6, 0.7], '#6b4526']
  if (i % 4 === 3) return [trunk, [[x, 1.1, z], [2.7, 0.9, 2.7], dark], [[x, 2, z], [2, 0.9, 2], light], [[x, 2.9, z], [1.3, 0.9, 1.3], dark], [[x, 3.8, z], [0.6, 0.7, 0.6], light]]
  return [trunk, [[x, 1.4, z], [2.6, 1.5, 2.6], dark], [[x, 2.9, z], [1.6, 1.1, 1.6], light], [[x + 1, 2.1, z + 0.9], [1.1, 0.9, 1.1], light], [[x - 1, 0, z + 1.2], [0.9, 0.5, 0.7], dark]]
}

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

// A low cell with bars, open at the top so prisoners can be seen
function dungeonParts() {
  const { x, z } = places.dungeon
  const parts = [[[x, 0, z], [9, 0.2, 6], '#4b4d5c'], [[x, 0.2, z - 2.8], [9, 2.6, 0.5], '#5d6072'], [[x, 2.3, z + 2.8], [8.4, 0.2, 0.2], '#23242e']]
  for (const side of [-4.3, 4.3]) parts.push([[x + side, 0.2, z], [0.5, 2.6, 6], '#5d6072'], [[x + side, 0.2, z + 2.8], [0.8, 3, 0.8], '#6d7084'], ...torch(x + side, 3.2, z + 2.8))
  for (let i = 0; i < 10; i++) parts.push([[x - 3.7 + i * 0.82, 0.2, z + 2.8], [0.12, 2.2, 0.12], '#23242e'])
  for (let i = 0; i < 6; i++) parts.push([[x - 3.8 + i * 1.5, 2.8, z - 2.8], [0.8, 0.45, 0.6], '#6d7084'], [[x - 3.2 + i * 1.3, 0.2, z - 1.6 + (i % 3) * 1.5], [1, 0.03, 0.9], '#565869'])
  return parts
}

// Ground, paths, trees, the gate, the dungeon and the notice board
export function makeLand(scene) {
  const land = new THREE.Group()
  const trees = [[-24, 4], [-23, -6], [-25, -16], [-22, -26], [-24, -36], [24, 5], [23, -5], [25, -15], [22, -27], [25, -37], [-8, 21], [7, 22], [-20, 22], [20, 21], [-28, 14], [-9, -42], [10, -43], [0, 26]]
  const lamps = [[-2, 5], [2, -5.5], [-2, -16.5], [2, -27.5], [-2, -38.5]]
  land.add(makeGround())
  // Small plants cast no shadow, which keeps the picture calm and fast
  draw(land, meadowParts()).castShadow = false
  draw(land, [...trees.flatMap(treeParts), ...lamps.flatMap(lamp), ...boardParts(), ...gateParts(), ...dungeonParts()])
  scene.add(land)
}
