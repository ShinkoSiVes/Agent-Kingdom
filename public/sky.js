import * as THREE from 'three'

// The light in the kingdom follows the clock of whoever has the page open.
// Add ?time=18:15 to the address to see another time of the day

// Each line is the light at one hour. In between, the light slowly changes from one line to the next.
// Hour, sun or moon [color, strength, position], sky [color from above, color from the ground, strength], lamps
const night = [['#8fa8ff', 0.8, [-22, 40, 26]], ['#7f94dc', '#3f4d62', 1.3], 1]
const day = (position) => [['#fff0cf', 2.4, position], ['#e8f1ff', '#7c8a5a', 2.1], 0]
const hours = [
  [0, ...night],
  [4.8, ...night],
  [6, ['#ffb08a', 1.5, [44, 17, 22]], ['#cdbce4', '#7a7468', 1.5], 0.5],
  [7.5, ['#ffe0b0', 2.2, [38, 28, 24]], ['#e6ecff', '#7c8a5a', 2], 0],
  [10, ...day([18, 42, 26])],
  [13, ...day([-6, 48, 26])],
  [16, ...day([-26, 36, 26])],
  [17.3, ['#ffc27c', 2.4, [-40, 23, 22]], ['#ffe2cc', '#807a58', 1.8], 0.2],
  [18.2, ['#ff8850', 2.2, [-46, 14, 20]], ['#dba6c2', '#7a6068', 1.5], 0.7],
  [19, ['#a88ae8', 0.9, [-38, 22, 22]], ['#9288cc', '#554f66', 1.35], 1],
  [20, ...night],
  [24, ...night]
]

function hourNow() {
  const chosen = new URLSearchParams(location.search).get('time')?.match(/^(\d{1,2})(?::(\d{2}))?$/)
  if (chosen) return (Number(chosen[1]) + Number(chosen[2] ?? 0) / 60) % 24
  const now = new Date()
  return now.getHours() + now.getMinutes() / 60
}

const mix = (from, to, part) => from + (to - from) * part
const mixColor = (color, from, to, part) => color.set(from).lerp(new THREE.Color(to), part)

// Where nothing grows there is only this plain green
const meadow = new THREE.Color('#78ad5b')

export function makeSky(scene, land) {
  const above = new THREE.HemisphereLight()
  const sun = new THREE.DirectionalLight()
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -64, right: 64, top: 64, bottom: -64, far: 190 })
  scene.background = new THREE.Color()
  scene.add(above, sun)

  // How much light falls on flat ground, so the plain green can be as bright as the drawn grass
  const onGround = () => {
    const height = sun.position.y / sun.position.length()
    return ['r', 'g', 'b'].map((part) => above.color[part] * above.intensity + sun.color[part] * sun.intensity * height)
  }

  function show(hour) {
    const next = hours.findIndex(([start]) => start > hour)
    const [from, sunFrom, skyFrom, lampsFrom] = hours[next - 1]
    const [to, sunTo, skyTo, lampsTo] = hours[next]
    const part = (hour - from) / (to - from)

    mixColor(sun.color, sunFrom[0], sunTo[0], part)
    sun.intensity = mix(sunFrom[1], sunTo[1], part)
    sun.position.set(...sunFrom[2].map((at, i) => mix(at, sunTo[2][i], part))).setLength(80)
    mixColor(above.color, skyFrom[0], skyTo[0], part)
    mixColor(above.groundColor, skyFrom[1], skyTo[1], part)
    above.intensity = mix(skyFrom[2], skyTo[2], part)
    land.setLamps(mix(lampsFrom, lampsTo, part))
    return onGround()
  }

  const noon = show(13)
  const follow = () => {
    const light = show(hourNow())
    scene.background.setRGB(...['r', 'g', 'b'].map((part, i) => meadow[part] * Math.min(1, light[i] / noon[i])))
  }
  follow()
  setInterval(follow, 30_000)
}
