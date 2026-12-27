import * as THREE from 'three'
import { box, makePerson } from './models.js'

// A small moving picture of one agent, for the screen where people add their own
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

// Draws into the canvas until it leaves the screen. Use setLook(look) to change the clothes meanwhile
export function showPortrait(canvas, look) {
  Object.assign(canvas, { width, height })
  canvas.style.imageRendering = 'pixelated'
  const ctx = canvas.getContext('2d')
  const scene = new THREE.Scene()
  const stand = new THREE.Group()
  const sun = new THREE.DirectionalLight('#fff0cf', 2.4)
  sun.position.set(-3, 5, 6)
  scene.add(new THREE.HemisphereLight('#e8f1ff', '#7c8a5a', 2.1), sun, stand)
  box(stand, [0, -0.2, 0], [1.5, 0.2, 1.5], '#7fb562')
  let person = null
  let changed = false
  let last = 0

  function setLook(next) {
    if (person) stand.remove(person)
    person = next && makePerson({ look: next }).body
    if (person) stand.add(person)
    changed = true
  }

  // About 20 small pictures a second is enough, and leaves the time to the big world
  function tick(now) {
    if (!canvas.checkVisibility()) return person && setLook(null)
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

  setLook(look)
  requestAnimationFrame(tick)
  return { setLook }
}
