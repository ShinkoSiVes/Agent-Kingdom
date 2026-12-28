import * as THREE from 'three'
import { box, draw } from './models.js'

// Decorations around the plaza on holidays, by the date on the computer of whoever has the page open.
// Add ?date=10-31 to the address to see another day

function today() {
  const chosen = new URLSearchParams(location.search).get('date')?.match(/^(\d{1,2})-(\d{1,2})$/)
  const now = new Date()
  return chosen ? new Date(now.getFullYear(), Number(chosen[1]) - 1, Number(chosen[2])) : now
}

// The browser knows the Chinese calendar, so the date is right every year
function chineseDay(date) {
  const parts = new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric' }).formatToParts(date)
  const read = (type) => parts.find((part) => part.type === type)?.value
  return read('month') === '1' ? Number(read('day')) : 0
}

// Easter Sunday follows the moon. This is the well-known way to work it out
function easterOf(year) {
  const century = Math.floor(year / 100)
  const golden = year % 19
  const moon = (19 * golden + century - Math.floor(century / 4) - Math.floor((8 * century + 13) / 25) + 15) % 30
  const full = moon - Math.floor(moon / 28) * (1 - Math.floor(29 / (moon + 1)) * Math.floor((21 - golden) / 11))
  const weekday = (year + Math.floor(year / 4) + full + 2 - century + Math.floor(century / 4)) % 7
  const day = full - weekday + 28
  return new Date(year, 2, day)
}

function holidayOn(date) {
  const month = date.getMonth() + 1
  const day = date.getDate()
  const fromEaster = Math.round((new Date(date.getFullYear(), month - 1, day) - easterOf(date.getFullYear())) / 86_400_000)
  if ((month === 12 && day === 31) || (month === 1 && day <= 2)) return 'newYear'
  if (month === 12) return 'christmas'
  if (month === 10 && day >= 24) return 'halloween'
  if (month === 2 && (day === 13 || day === 14)) return 'valentine'
  // From the evening before. Browsers can be a day late when the new moon comes around midnight, as in 2027
  const tomorrow = new Date(date.getFullYear(), month - 1, day + 1)
  const chinese = chineseDay(tomorrow)
  if (chinese >= 1 && chinese <= 6) return 'chineseNewYear'
  if (fromEaster >= -2 && fromEaster <= 1) return 'easter'
  return null
}

// ---------- What stands around the plaza ----------

const big = [-6.8, 8.2]
const second = [5.8, 10.8]
const spots = [[-8.9, 8.7], [-5.2, 6.7], [-4.2, 8.3], [4.6, 7.6], [8, 6.3], [7.4, 10.6], [-5.9, 17.6], [4.6, 19.2]]

// Moves a drawn model to its place
const at = ([x, z], parts) => parts.map(([[px, py, pz], size, color]) => [[px + x, py, pz + z], size, color])

function present(color, ribbon, wide = 0.8) {
  return [[[0, 0, 0], [wide, wide * 0.8, wide], color], [[0, 0, 0], [wide * 0.2, wide * 0.83, wide + 0.04], ribbon], [[0, 0, 0], [wide + 0.04, wide * 0.83, wide * 0.2], ribbon], [[0, wide * 0.8, 0], [wide * 0.4, 0.16, wide * 0.2], ribbon]]
}

function christmasTree() {
  const parts = [[[0, 0, 0], [0.9, 1.1, 0.9], '#6b4526']]
  const balls = ['#e23b3b', '#ffc53d', '#6cc3ea', '#e5488d']
  for (let i = 0; i < 6; i++) {
    const wide = 4.2 - i * 0.66
    const y = 0.9 + i * 0.95
    parts.push([[0, y, 0], [wide, 0.7, wide], i % 2 ? '#2f7a45' : '#27683a'], [[0, y + 0.7, 0], [wide - 0.7, 0.25, wide - 0.7], '#f2f7ff'])
    for (let j = 0; j < 3; j++) {
      const along = (j - 1) * wide * 0.32
      parts.push([[along, y + 0.1, wide / 2 + 0.08], [0.3, 0.3, 0.24], balls[(i + j) % 4]], [[wide / 2 + 0.08, y + 0.1, along], [0.24, 0.3, 0.3], balls[(i + j + 2) % 4]])
    }
  }
  return parts
}

const snowman = () => [
  [[0, 0, 0], [1.3, 1.1, 1.3], '#f7fbff'], [[0, 1.1, 0], [1, 0.8, 1], '#ffffff'], [[0, 1.9, 0], [0.75, 0.65, 0.75], '#f7fbff'],
  [[0, 1.8, 0], [0.95, 0.2, 0.95], '#d43c3c'], [[0, 2.15, 0.5], [0.13, 0.13, 0.35], '#f0862e'], [[-0.18, 2.3, 0.38], [0.1, 0.1, 0.06], '#23242e'], [[0.18, 2.3, 0.38], [0.1, 0.1, 0.06], '#23242e'],
  [[0, 2.55, 0], [1.05, 0.12, 1.05], '#23242e'], [[0, 2.67, 0], [0.65, 0.55, 0.65], '#23242e'], [[0.75, 1.4, 0], [0.7, 0.1, 0.1], '#6b4526'], [[-0.75, 1.4, 0], [0.7, 0.1, 0.1], '#6b4526']
]

const pumpkin = (wide) => [[[0, 0, 0], [wide, wide * 0.8, wide * 0.9], '#e8792a'], [[0, 0, 0], [wide * 0.6, wide * 0.84, wide * 0.96], '#f08f3c'], [[0, wide * 0.82, 0], [wide * 0.16, wide * 0.24, wide * 0.16], '#4f7a35']]
const grave = () => [[[0, 0, 0], [1.5, 0.12, 1.9], '#5e4a36'], [[0, 0, -0.8], [1.1, 1.3, 0.3], '#8b8e9d'], [[0, 1.3, -0.8], [0.75, 0.22, 0.3], '#8b8e9d'], [[0, 0.55, -0.63], [0.5, 0.1, 0.05], '#5a5d70'], [[0, 0.4, -0.63], [0.1, 0.45, 0.05], '#5a5d70']]
const rockets = () => ['#e23b3b', '#3f6fd1', '#ffc53d'].flatMap((color, i) => [[[i * 0.7 - 0.7, 0, 0], [0.1, 1, 0.1], '#6b4526'], [[i * 0.7 - 0.7, 0.8, 0], [0.36, 1, 0.36], color], [[i * 0.7 - 0.7, 1.8, 0], [0.24, 0.24, 0.24], '#f4f1e6']])
const egg = (color, band, wide = 0.6) => [[[0, 0, 0], [wide * 0.7, wide * 1.3, wide * 0.7], color], [[0, wide * 0.15, 0], [wide, wide * 0.8, wide], color], [[0, wide * 0.45, 0], [wide * 1.04, wide * 0.22, wide * 1.04], band]]

// A heart of small blocks, row by row from the bottom
function heart(size) {
  return ['..x..', '.xxx.', 'xxxxx', 'xxxxx', 'xx.xx'].flatMap((row, y) => [...row].flatMap((block, x) => (block === 'x' ? [[[(x - 2) * size, 0.9 + y * size, 0], [size, size, size], (x + y) % 3 ? '#e5488d' : '#f06ba6']] : [])))
}

function redGate() {
  const parts = []
  for (const side of [-1.9, 1.9]) parts.push([[side, 0, 0], [0.7, 0.3, 0.7], '#8b8e9d'], [[side, 0.3, 0], [0.45, 3.4, 0.45], '#c62828'])
  parts.push([[0, 3.1, 0], [4.6, 0.5, 0.35], '#c62828'], [[0, 3.2, 0.2], [1.6, 0.36, 0.06], '#ffc53d'], [[0, 3.7, 0], [5.6, 0.25, 1.3], '#2f7d6b'], [[0, 3.95, 0], [4.6, 0.25, 0.8], '#3b9480'], [[0, 4.2, 0], [3.4, 0.2, 0.35], '#ffc53d'])
  for (const side of [-2.8, 2.8]) parts.push([[side, 3.85, 0], [0.3, 0.4, 1.3], '#ffc53d'])
  return parts
}

const colors = ['#e23b3b', '#ffc53d', '#3f9e5a', '#6cc3ea', '#e5488d', '#9a6be0']
const around = (make) => spots.flatMap((spot, i) => at(spot, make(i)))

const holidays = {
  christmas: {
    greeting: 'Merry Christmas!',
    bulbs: ['#ff4d4d', '#57d977', '#ffd24d', '#66b8ff'],
    falling: ['#ffffff', '#eaf4ff'],
    parts: () => [...at(big, christmasTree()), ...at(second, snowman()), ...at([-8.9, 9.6], present('#d43c3c', '#ffc53d', 1)), ...at([-7.2, 11], present('#3f6fd1', '#f4f1e6')), ...at([-5.2, 10.4], present('#3f9e5a', '#e23b3b', 0.9)), ...at([-4.3, 9.2], present('#ffc53d', '#d43c3c', 0.6)), ...at([4.6, 18.9], present('#e5488d', '#f4f1e6'))],
    glowing: () => [[[big[0], 6.6, big[1]], [0.9, 0.9, 0.3], '#ffe066'], [[big[0], 6.75, big[1]], [0.3, 0.6, 0.9], '#ffe066']]
  },
  newYear: {
    greeting: 'Happy New Year!',
    bulbs: ['#ffd24d', '#ffffff', '#66b8ff'],
    falling: colors,
    fireworks: true,
    parts: () => [...at(big, rockets()), ...at(second, rockets())],
    glowing: () => []
  },
  chineseNewYear: {
    greeting: 'Happy Chinese New Year!',
    bulbs: ['#ff3b30', '#ff3b30', '#ffcf40'],
    lanterns: true,
    fireworks: true,
    parts: () => [...at(big, redGate()), ...at(second, rockets())],
    glowing: () => []
  },
  valentine: {
    greeting: "Happy Valentine's Day!",
    bulbs: ['#ff6fa8', '#ffffff', '#ff4d6d'],
    falling: ['#ff9dc4', '#ffc2da', '#ff6fa8'],
    parts: () => [...at(big, heart(0.75)), ...at(second, heart(0.4)), ...around((i) => [[[0, 0, 0], [0.1, 0.5, 0.1], '#4a8c4a'], [[0, 0.45, 0], [0.36, 0.34, 0.36], i % 2 ? '#e23b5a' : '#ff8fb8']])],
    glowing: () => []
  },
  easter: {
    greeting: 'Happy Easter!',
    bulbs: ['#ffb3d1', '#b3e5ff', '#fff0a3', '#c4f0b8'],
    parts: () => [...at(big, egg('#ffb3d1', '#ffffff', 2.4)), ...at(second, egg('#b3e5ff', '#fff0a3', 1.5)), ...around((i) => egg(['#ffb3d1', '#b3e5ff', '#fff0a3', '#c4f0b8'][i % 4], '#ffffff'))],
    glowing: () => []
  },
  halloween: {
    greeting: 'Happy Halloween!',
    bulbs: ['#ff8a1f', '#a04ac0', '#7bd14a'],
    ghosts: true,
    parts: () => [...at(big, pumpkin(2.8)), ...at(second, grave()), ...at([8.2, 7.4], grave()), ...around((i) => pumpkin(0.7 + (i % 3) * 0.25))],
    // Eyes and mouth of the big pumpkin, on the two sides you can see
    glowing: () => [-0.6, 0.6].flatMap((side) => [[[big[0] + side, 1.25, big[1] + 1.36], [0.5, 0.5, 0.06], '#ffd24d'], [[big[0] + 1.42, 1.25, big[1] + side], [0.06, 0.5, 0.5], '#ffd24d']]).concat([[[big[0], 0.55, big[1] + 1.36], [1.6, 0.32, 0.06], '#ffd24d'], [[big[0] + 1.42, 0.55, big[1]], [0.06, 0.32, 1.6], '#ffd24d']])
  }
}

// ---------- Things that move ----------

// Small lights on ropes between four posts. Every other light is dimmer, and they take turns
function lights(parent, bulbs, lanterns) {
  const posts = [[-5, 8.4], [5.4, 8.8], [4.4, 18.4], [-5, 17.9]]
  const parts = [[], []]
  draw(parent, posts.flatMap(([x, z]) => [[[x, 0, z], [0.22, 3.8, 0.22], '#6b4526'], [[x, 3.8, z], [0.36, 0.2, 0.36], '#8d5a2f']]))
  const count = lanterns ? 7 : 13
  const rope = []
  posts.forEach(([x, z], side) => {
    const [toX, toZ] = posts[(side + 1) % 4]
    for (let i = 0; i <= 80; i++) rope.push([[x + (toX - x) * i / 80, 3.66 - Math.sin(i / 80 * Math.PI) * 0.9, z + (toZ - z) * i / 80], [0.13, 0.08, 0.13], '#4a3526'])
    for (let i = 1; i < count; i++) {
      const part = i / count
      const hang = 3.7 - Math.sin(part * Math.PI) * 0.9
      const size = lanterns ? [0.55, 0.6, 0.55] : [0.24, 0.24, 0.24]
      parts[i % 2].push([[x + (toX - x) * part, hang - size[1], z + (toZ - z) * part], size, bulbs[(i + side) % bulbs.length]])
    }
  })
  draw(parent, rope).castShadow = false
  const [one, two] = parts.map((list) => {
    const mesh = draw(parent, list)
    mesh.castShadow = false
    mesh.material = new THREE.MeshBasicMaterial()
    return mesh.material
  })
  return (time) => {
    const turn = Math.floor(time * 1.2) % 2
    one.color.setScalar(turn ? 1 : 0.6)
    two.color.setScalar(turn ? 0.6 : 1)
  }
}

// A cloud of pixels. `move` puts each of them in its place for every picture
function pixels(parent, count, size, colorOf, move) {
  const spots = new Float32Array(count * 3)
  const shades = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) new THREE.Color(colorOf(i)).toArray(shades, i * 3)
  const shape = new THREE.BufferGeometry()
  shape.setAttribute('position', new THREE.BufferAttribute(spots, 3))
  shape.setAttribute('color', new THREE.BufferAttribute(shades, 3))
  const cloud = new THREE.Points(shape, new THREE.PointsMaterial({ size, sizeAttenuation: false, vertexColors: true }))
  cloud.frustumCulled = false
  parent.add(cloud)
  return (time) => { move(spots, time); shape.attributes.position.needsUpdate = true }
}

function snowOrConfetti(parent, shades) {
  const flakes = Array.from({ length: 420 }, () => ({ x: Math.random() * 90 - 45, z: Math.random() * 90 - 35, start: Math.random() * 24, speed: 1.6 + Math.random() * 1.6 }))
  return pixels(parent, flakes.length, 2, (i) => shades[i % shades.length], (spots, time) => flakes.forEach(({ x, z, start, speed }, i) => {
    const y = 24 - ((start + time * speed) % 24)
    spots.set([x + Math.sin(time * 0.8 + start) * 0.8, y, z], i * 3)
  }))
}

// Four rockets that burst one after the other, always somewhere else
function fireworks(parent) {
  const sparks = 44
  const bursts = Array.from({ length: 4 }, (_, i) => ({ wait: i * 0.8, x: 0, z: 0, round: -1 }))
  const rays = Array.from({ length: sparks }, () => new THREE.Vector3().randomDirection().multiplyScalar(3 + Math.random() * 1.5))
  return pixels(parent, bursts.length * sparks, 3, (i) => colors[Math.floor(i / sparks) + (i % 3 ? 0 : 1)], (spots, time) => bursts.forEach((burst, b) => {
    const round = Math.floor((time + burst.wait) / 3.2)
    if (round !== burst.round) Object.assign(burst, { round, x: Math.random() * 34 - 22, z: Math.random() * 22 - 14 })
    const age = (time + burst.wait) % 3.2
    rays.forEach((ray, i) => {
      const spread = Math.min(1, Math.max(0, age - 0.7) * 1.4) ** 0.5
      // It flies up first, then opens and sinks. Before and after that it waits below the ground
      const y = age < 0.7 ? age * 18 : 12.6 + ray.y * spread - (age - 0.7) ** 2 * 1.6
      spots.set([burst.x + ray.x * spread, age > 2.5 ? -20 : y, burst.z + ray.z * spread], (b * sparks + i) * 3)
    })
  }))
}

function ghosts(parent) {
  const sheet = new THREE.MeshBasicMaterial({ color: '#f2f0ff', transparent: true, opacity: 0.85 })
  const dark = new THREE.MeshBasicMaterial({ color: '#23242e' })
  const all = [[-9, 7], [8.5, 9.5], [-3, 19.5]].map(([x, z]) => {
    const body = new THREE.Group()
    box(body, [0, 0.3, 0], [0.9, 1.2, 0.8], sheet)
    box(body, [0, 1.5, 0], [0.65, 0.25, 0.6], sheet)
    for (const side of [-0.2, 0.2]) box(body, [side, 1.05, 0.42], [0.16, 0.24, 0.05], dark)
    body.traverse((part) => (part.castShadow = false))
    parent.add(body)
    return { body, x, z }
  })
  return (time) => all.forEach(({ body, x, z }, i) => {
    body.position.set(x + Math.sin(time * 0.5 + i * 2) * 1.6, 0.9 + Math.sin(time * 1.6 + i) * 0.35, z + Math.cos(time * 0.4 + i) * 1.2)
    body.rotation.y = 0.6 + Math.sin(time * 0.5 + i) * 0.5
  })
}

// Decorates the kingdom for today. Gives back what to call for every picture, and the greeting
export function celebrate(scene) {
  const holiday = holidays[holidayOn(today())]
  if (!holiday) return { greeting: '', update() {} }
  const group = new THREE.Group()
  draw(group, holiday.parts())
  for (const [position, size, color] of holiday.glowing()) box(group, position, size, new THREE.MeshBasicMaterial({ color })).castShadow = false
  const moving = [
    lights(group, holiday.bulbs, holiday.lanterns),
    holiday.falling && snowOrConfetti(group, holiday.falling),
    holiday.fireworks && fireworks(group),
    holiday.ghosts && ghosts(group)
  ].filter(Boolean)
  scene.add(group)
  for (const move of moving) move(4)
  return { greeting: holiday.greeting, update: (time) => moving.forEach((move) => move(time)) }
}
