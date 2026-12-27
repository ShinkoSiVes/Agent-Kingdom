import * as THREE from 'three'

// Everything in the kingdom is made of plain boxes, so no model files are needed
const cube = new THREE.BoxGeometry(1, 1, 1)
const materials = new Map()

function paint(color) {
  if (!materials.has(color)) materials.set(color, new THREE.MeshLambertMaterial({ color }))
  return materials.get(color)
}

// Position is the middle of the box's bottom face
export function box(parent, [x, y, z], [w, h, d], color) {
  const mesh = new THREE.Mesh(cube, typeof color === 'string' ? paint(color) : color)
  mesh.scale.set(w, h, d)
  mesh.position.set(x, y + h / 2, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

const outfits = { plan: '#3f6fd1', code: '#d9772b', 'front-end': '#2fa39a', guard: '#8b93a6', demolish: '#e0b020' }
const hairs = ['#5b3a21', '#2a2430', '#c9973f', '#8d4a2b', '#6d6f7c']

export function outfitOf(agent) {
  return agent.bad ? '#7a2f96' : outfits[agent.skills[0]] ?? '#8a8f9c'
}

export function makePerson(agent) {
  const body = new THREE.Group()
  const color = outfitOf(agent)
  const hair = agent.bad ? '#25142c' : hairs[[...agent.name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % hairs.length]
  const legs = [box(body, [-0.17, 0, 0], [0.24, 0.45, 0.28], '#33384d'), box(body, [0.17, 0, 0], [0.24, 0.45, 0.28], '#33384d')]
  box(body, [0, 0.45, 0], [0.7, 0.65, 0.4], color)
  box(body, [-0.45, 0.5, 0], [0.2, 0.58, 0.28], color)
  box(body, [0.45, 0.5, 0], [0.2, 0.58, 0.28], color)
  box(body, [0, 1.1, 0], [0.62, 0.56, 0.56], '#eab98d')
  box(body, [0, 1.56, 0], [0.68, 0.2, 0.62], hair)
  box(body, [0, 1.3, -0.26], [0.68, 0.36, 0.12], hair)
  box(body, [-0.15, 1.3, 0.28], [0.1, 0.13, 0.03], agent.bad ? '#ff3b3b' : '#1c1c28')
  box(body, [0.15, 1.3, 0.28], [0.1, 0.13, 0.03], agent.bad ? '#ff3b3b' : '#1c1c28')
  // One thing to tell the jobs apart: the analyst's scroll, the builder's helmet, the designer's brush
  if (agent.skills[0] === 'plan') box(body, [0.5, 0.45, 0.28], [0.2, 0.5, 0.2], '#f3e3bd')
  if (agent.skills[0] === 'code' && !agent.bad) box(body, [0, 1.6, 0], [0.8, 0.22, 0.76], '#ffc53d')
  if (agent.skills[0] === 'front-end') {
    box(body, [0.5, 0.4, 0.28], [0.09, 0.6, 0.09], '#7a4c26')
    box(body, [0.5, 1, 0.28], [0.18, 0.2, 0.18], '#e5488d')
  }
  if (agent.skills[0] === 'guard') {
    box(body, [0, 1.5, 0], [0.76, 0.34, 0.7], '#c3cad8')
    box(body, [0, 1.84, 0], [0.16, 0.25, 0.5], '#d43c3c')
    box(body, [0.62, 0, 0.2], [0.1, 2.3, 0.1], '#7a4c26')
    box(body, [0.62, 2.3, 0.2], [0.2, 0.35, 0.12], '#e8ecf5')
  }
  if (agent.skills[0] === 'demolish') {
    box(body, [0, 1.6, 0], [0.8, 0.26, 0.76], '#d43c3c')
    box(body, [0.6, 0.3, 0.3], [0.12, 1.7, 0.12], '#7a4c26')
    box(body, [0.6, 1.8, 0.3], [0.8, 0.45, 0.45], '#4b4d5c')
  }
  return { body, legs }
}

const sizes = { hut: { w: 5, d: 4, rows: 3 }, hall: { w: 7, d: 5, rows: 4 } }
const roofColors = ['#b5482f', '#3f6fd1', '#4d8a4a', '#8a4fa8', '#c08a2b']

// A building made of the same three parts as a project. Each part is shown or hidden on its own
export class Building {
  constructor(size, index) {
    const { w, d, rows } = sizes[size]
    this.size = size
    this.width = w
    this.depth = d
    this.group = new THREE.Group()
    this.falling = []
    this.wallTarget = 0
    this.wallsShown = 0

    this.plan = new THREE.Group()
    box(this.plan, [0, 0.02, 0], [w + 1.4, 0.04, d + 1.4], '#2f62c9')
    for (let x = -w / 2; x <= w / 2; x++) box(this.plan, [x, 0.06, 0], [0.07, 0.02, d], '#bcd3ff')
    for (let z = -d / 2; z <= d / 2; z++) box(this.plan, [0, 0.06, z], [w, 0.02, 0.07], '#bcd3ff')

    this.foundation = new THREE.Group()
    box(this.foundation, [0, 0, 0], [w + 0.8, 0.3, d + 0.8], '#8d8f98')
    box(this.foundation, [0, 0.3, 0], [w, 0.05, d], '#b98d5b')
    box(this.foundation, [0, 0, d / 2 + 0.75], [1.4, 0.16, 0.7], '#a2a4ad')

    this.bricks = []
    for (let row = 0; row < rows; row++) {
      for (let x = 0; x < w; x++) {
        for (let z = 0; z < d; z++) {
          const edge = x === 0 || x === w - 1 || z === 0 || z === d - 1
          const door = z === d - 1 && x === Math.floor(w / 2) && row < 2
          const window = row === 1 && ((z === d - 1 && (x === 1 || x === w - 2)) || (x === w - 1 && z === Math.floor(d / 2)))
          if (!edge || door) continue
          const corner = (x === 0 || x === w - 1) && (z === 0 || z === d - 1)
          const color = window ? '#9fdcf5' : corner ? '#7a5232' : (x + z + row) % 3 ? '#e6d3ad' : '#dcc598'
          const brick = box(this.group, [x - w / 2 + 0.5, 0.35 + row * 0.8, z - d / 2 + 0.5], [1, 0.8, 1], color)
          // Thin walls leave room to see the interior
          if (z === 0 || z === d - 1) { brick.scale.z = 0.4; brick.position.z += z === 0 ? -0.3 : 0.3 }
          else { brick.scale.x = 0.4; brick.position.x += x === 0 ? -0.3 : 0.3 }
          brick.userData.home = brick.position.clone()
          brick.visible = false
          this.bricks.push(brick)
        }
      }
    }

    this.roof = new THREE.Group()
    this.roofPaint = new THREE.MeshLambertMaterial({ color: roofColors[index % roofColors.length], transparent: true, opacity: 0.16, depthWrite: false })
    const steps = Math.ceil((d + 1) / 2)
    for (let i = 0; i < steps; i++) {
      const slab = box(this.roof, [0, 0.35 + rows * 0.8 + i * 0.45, 0], [w + 0.9, 0.45, d + 1 - i * 2], this.roofPaint)
      slab.castShadow = false
    }
    this.flag = new THREE.Group()
    const top = 0.35 + rows * 0.8 + steps * 0.45
    box(this.flag, [0, top, 0], [0.12, 1.5, 0.12], '#5b3a21')
    box(this.flag, [0.5, top + 0.8, 0], [0.9, 0.6, 0.08], '#ffc53d')

    this.interior = new THREE.Group()
    box(this.interior, [0, 0.36, 0], [w - 2.4, 0.04, d - 2], '#c4463f')
    box(this.interior, [-w / 2 + 1.4, 0.36, -0.4], [1, 0.7, 1.2], '#8d5a2f')
    box(this.interior, [-w / 2 + 1.4, 1.06, -0.4], [0.5, 0.35, 0.5], '#ffe28a')
    box(this.interior, [w / 2 - 1.3, 0.36, -d / 2 + 0.9], [1.2, 1.5, 0.5], '#6c4424')
    box(this.interior, [w / 2 - 1.3, 1, -d / 2 + 1.18], [1, 0.3, 0.1], '#2fa39a')
    box(this.interior, [0.4, 0.36, 0.3], [0.6, 0.5, 0.6], '#3f6fd1')

    this.group.add(this.plan, this.foundation, this.roof, this.flag, this.interior)
    this.foundation.visible = this.roof.visible = this.flag.visible = this.interior.visible = false
  }

  // Everything above the ground falls. The roof goes first, so the walls can be seen falling
  tearDown() {
    this.roof.visible = this.flag.visible = this.interior.visible = false
    this.falling = this.bricks.filter((brick) => brick.visible)
    for (const brick of this.falling) brick.userData.speed = Math.random() * 3 - 1
    this.wallTarget = this.wallsShown = 0
  }

  layFoundation() {
    this.foundation.visible = true
  }

  // While work is going on the walls creep up, but they are only full once the guard has passed them
  setWalls(partState, instant) {
    if (partState === 'failed') {
      this.falling = this.bricks.slice(this.wallsShown / 3).filter((brick) => brick.visible)
      for (const brick of this.falling) brick.userData.speed = Math.random() * 2
    }
    this.wallTarget = { working: 0.7, passed: 1, failed: 0.33 }[partState] * this.bricks.length
    this.roof.visible = partState === 'passed'
    if (instant) this.showWalls(this.wallTarget)
  }

  setInterior(partState) {
    this.interior.visible = partState !== 'failed'
  }

  finish() {
    this.plan.visible = false
    this.flag.visible = true
    this.roofPaint.opacity = 1
    this.roofPaint.transparent = false
    this.roofPaint.depthWrite = true
    this.roofPaint.needsUpdate = true
    for (const slab of this.roof.children) slab.castShadow = true
  }

  // Back to build mode, so you can look inside again while a change is made
  reopen() {
    this.plan.visible = true
    this.flag.visible = false
    this.roofPaint.opacity = 0.16
    this.roofPaint.transparent = true
    this.roofPaint.depthWrite = false
    this.roofPaint.needsUpdate = true
    for (const slab of this.roof.children) slab.castShadow = false
  }

  showWalls(count) {
    this.wallsShown = count
    this.bricks.forEach((brick, i) => {
      if (!this.falling.includes(brick)) brick.visible = i < count
    })
  }

  update(seconds) {
    if (this.falling.length) {
      for (const brick of this.falling) {
        brick.userData.speed += seconds * 14
        brick.position.y -= brick.userData.speed * seconds
        brick.rotation.x += seconds * 3
        if (brick.position.y < -1) {
          brick.position.copy(brick.userData.home)
          brick.rotation.x = 0
          brick.visible = false
          this.falling = this.falling.filter((other) => other !== brick)
        }
      }
      if (!this.falling.length) this.showWalls(this.wallTarget)
      return
    }
    const gap = this.wallTarget - this.wallsShown
    if (gap) this.showWalls(this.wallsShown + Math.sign(gap) * Math.min(Math.abs(gap), seconds * (this.wallTarget === this.bricks.length ? 40 : 6)))
  }
}

export const places = {
  plaza: { x: 0, z: 13 },
  guard: { x: 12.2, z: 17 },
  demolisher: { x: 5.6, z: 17.4 },
  gate: { x: 16, z: 13 },
  outside: { x: 25, z: 13 },
  dungeon: { x: -15, z: 13 }
}

// Ground, paths, trees, the gate, the dungeon and the notice board
export function makeLand(scene) {
  const land = new THREE.Group()
  const size = 96
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size })
  const ctx = canvas.getContext('2d')
  const greens = ['#7fb562', '#78ad5b', '#86bd68', '#71a555']
  // A fixed pattern, so the land looks the same on every visit
  const noise = (x, y) => Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1
  for (let x = 0; x < size; x++) for (let y = 0; y < size; y++) {
    const wx = x - size / 2, wz = y - size / 2
    const road = Math.abs(wz - 14) < 2 && wx > -14 && wx < 48
    const lane = Math.abs(wx) < 1.5 && wz > -40 && wz < 14
    const plaza = Math.hypot(wx, wz - 13) < 6
    ctx.fillStyle = road || lane || plaza ? (noise(x, y) > 0.5 ? '#d3b57f' : '#caaa72') : greens[Math.floor(noise(x, y) * 4)]
    ctx.fillRect(x, y, 1, 1)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.magFilter = texture.minFilter = THREE.NearestFilter
  texture.colorSpace = THREE.SRGBColorSpace
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshLambertMaterial({ map: texture }))
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  land.add(ground)

  const trees = [[-24, 4], [-23, -6], [-25, -16], [-22, -26], [-24, -36], [24, 5], [23, -5], [25, -15], [22, -27], [25, -37], [-8, 21], [7, 22], [-20, 22], [20, 21], [-28, 14], [-9, -42], [10, -43], [0, 26]]
  trees.forEach(([x, z], i) => {
    box(land, [x, 0, z], [0.7, 1.6, 0.7], '#6b4526')
    box(land, [x, 1.4, z], [2.6, 1.5, 2.6], i % 2 ? '#3f7d43' : '#4a8c4a')
    box(land, [x, 2.9, z], [1.6, 1.2, 1.6], i % 2 ? '#4a8c4a' : '#58994f')
  })

  // Notice board: the directory agents search
  box(land, [-2.2, 0, 9], [0.2, 1.8, 0.2], '#6b4526')
  box(land, [2.2, 0, 9], [0.2, 1.8, 0.2], '#6b4526')
  box(land, [0, 0.9, 9], [4.8, 1.5, 0.2], '#8d5a2f')
  for (let i = 0; i < 4; i++) box(land, [-1.6 + i * 1.05, 1.2, 9.12], [0.7, 0.85, 0.04], '#f3e3bd')

  // Gate
  for (const z of [10, 17]) {
    box(land, [16, 0, z], [2, 4.4, 2], '#9a9daa')
    box(land, [16, 4.4, z], [2.4, 0.6, 2.4], '#b3b6c2')
  }
  box(land, [16, 3.6, 13.5], [1, 0.9, 5], '#83869a')

  // Dungeon: a low cell with bars, open at the front so prisoners can be seen
  const { x, z } = places.dungeon
  box(land, [x, 0, z], [9, 0.2, 6], '#4b4d5c')
  box(land, [x, 0.2, z - 2.8], [9, 2.6, 0.5], '#5d6072')
  for (const side of [-4.3, 4.3]) box(land, [x + side, 0.2, z], [0.5, 2.6, 6], '#5d6072')
  for (let i = 0; i < 10; i++) box(land, [x - 3.7 + i * 0.82, 0.2, z + 2.8], [0.12, 2.2, 0.12], '#23242e')
  box(land, [x, 2.4, z + 2.8], [8.4, 0.2, 0.2], '#23242e')
  scene.add(land)
}
