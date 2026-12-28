import * as THREE from 'three'
import { box, Home, makePerson } from './models.js'

// Small moving pictures of an agent and its house, for the screen where people add their own
const width = 90
const height = 110
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const camera = new THREE.OrthographicCamera(-1.35, 1.35, 1.65, -1.65, 1, 20)
camera.position.set(0, 4.1, 8)
camera.lookAt(0, 1.1, 0)

// One small renderer is shared by all portraits, because a browser only allows a few of them
let renderer = null
function getRenderer() {
  if (renderer) return renderer
  renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true })
  renderer.setSize(width, height, false)
  return renderer
}

// Draws into the canvas until it leaves the screen. Use show(thing) to change what stands there meanwhile
function showModel(canvas, first) {
  Object.assign(canvas, { width, height })
  canvas.style.imageRendering = 'pixelated'
  const ctx = canvas.getContext('2d')
  const scene = new THREE.Scene()
  const stand = new THREE.Group()
  const sun = new THREE.DirectionalLight('#fff0cf', 2.4)
  sun.position.set(-3, 5, 6)
  scene.add(new THREE.HemisphereLight('#e8f1ff', '#7c8a5a', 2.1), sun, stand)
  box(stand, [0, -0.2, 0], [1.5, 0.2, 1.5], '#7fb562')
  let thing = null
  let changed = false
  let last = 0

  function show(next) {
    if (thing) stand.remove(thing)
    thing = next
    if (thing) stand.add(thing)
    changed = true
  }

  // About 20 small pictures a second is enough, and leaves the time to the big world
  function tick(now) {
    if (!canvas.checkVisibility()) return thing && show(null)
    requestAnimationFrame(tick)
    if (now - last < 48) return
    const seconds = Math.min(0.1, (now - last) / 1000)
    last = now
    if (calm.matches && !changed && stand.rotation.y === 0) return
    stand.rotation.y = calm.matches ? 0 : stand.rotation.y + seconds * 0.8
    changed = false
    getRenderer().render(scene, camera)
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(renderer.domElement, 0, 0)
  }

  show(first)
  requestAnimationFrame(tick)
  return show
}

export function showPortrait(canvas, look) {
  const person = (one) => makePerson({ look: one }).body
  const show = showModel(canvas, person(look))
  return { setLook: (next) => show(person(next)) }
}

export function showHouse(canvas, model, doorColor) {
  const house = (id, color) => {
    const { group } = new Home(id, color)
    // The manor is bigger, and its tower stands to the right
    group.scale.setScalar(id === 'opus' ? 0.165 : 0.235)
    if (id === 'opus') group.position.x = -0.25
    return group
  }
  const show = showModel(canvas, house(model, doorColor))
  return { setHouse: (id, color) => show(house(id, color)) }
}
