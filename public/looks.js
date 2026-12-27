// What people wear. Only lists and simple rules, no 3D, so the server can use this file to check a look
// Every part is a box: [position, size, color]

// Turns an id into a number, then uses it to choose from lists. The same id always chooses the same things
export function chooser(id) {
  let number = 2166136261
  for (const letter of String(id)) number = Math.imul(number ^ letter.charCodeAt(0), 16777619) >>> 0
  number = (number ^ (number >>> 15)) >>> 0
  return (list) => {
    const choice = list[number % list.length]
    number = Math.floor(number / list.length)
    return choice
  }
}

// ---------- Looks. 'hidden' ones cannot be chosen by people ----------

export const outfits = {
  blue: { name: 'Blue', color: '#3f6fd1', accent: '#ffc53d', hair: '#8d4a2b' },
  orange: { name: 'Orange', color: '#d9772b', accent: '#3a3f55', hair: '#2a2430' },
  teal: { name: 'Teal', color: '#2fa39a', accent: '#e5488d', hair: '#8f92a0' },
  red: { name: 'Red', color: '#d13f4c', accent: '#f4f1e6', hair: '#2a2430' },
  pink: { name: 'Pink', color: '#f08cb4', accent: '#7c2740', hair: '#5b3a21' },
  white: { name: 'White', color: '#f0ebdc', accent: '#d43c3c', hair: '#b5482f' },
  navy: { name: 'Navy', color: '#2d3350', accent: '#6cc3ea', hair: '#d9a94a' },
  sky: { name: 'Sky blue', color: '#6cc3ea', accent: '#ff8a5c', hair: '#5b3a21' },
  brown: { name: 'Brown', color: '#8a5a3a', accent: '#2fa39a', hair: '#d9a94a' },
  yellow: { name: 'Yellow', color: '#e8c23a', accent: '#3f6fd1', hair: '#2a2430' },
  forest: { name: 'Forest green', color: '#1f6b52', accent: '#ffc53d', hair: '#b5482f' },
  lavender: { name: 'Lavender', color: '#a58be0', accent: '#f4f1e6', hair: '#8f92a0' },
  wine: { name: 'Wine red', color: '#7c2740', accent: '#e8c23a', hair: '#5b3a21' },
  mint: { name: 'Mint', color: '#9be8d0', accent: '#8a5fc0', hair: '#2a2430' },
  steel: { hidden: true, color: '#8b93a6', accent: '#d43c3c', hair: '#6d6f7c' },
  gold: { hidden: true, color: '#e0b020', accent: '#d43c3c', hair: '#2a2430' },
  shadow: { hidden: true, color: '#7a2f96', accent: '#4a1c5e', hair: '#25142c' }
}
export const skins = {
  light: { name: 'Light', color: '#f6d3b0' },
  peach: { name: 'Peach', color: '#eab98d' },
  tan: { name: 'Tan', color: '#c98d5e' },
  brown: { name: 'Brown', color: '#9a6340' },
  dark: { name: 'Dark', color: '#6b4229' }
}

// Every hat and accessory gets the outfit's accent color and the hair color
export const hats = {
  short: { name: 'Short hair', parts: () => [] },
  long: { name: 'Long hair', parts: (color, hair) => [[[-0.36, 0.85, -0.06], [0.14, 0.8, 0.46], hair], [[0.36, 0.85, -0.06], [0.14, 0.8, 0.46], hair], [[0, 0.8, -0.3], [0.8, 0.8, 0.16], hair]] },
  spiky: { name: 'Spiky hair', parts: (color, hair) => [[[-0.22, 1.74, 0.1], [0.18, 0.24, 0.18], hair], [[0.04, 1.74, -0.05], [0.2, 0.38, 0.2], hair], [[0.25, 1.74, 0.08], [0.16, 0.2, 0.18], hair]] },
  bun: { name: 'Hair bun', parts: (color, hair) => [[[0, 1.72, -0.12], [0.36, 0.34, 0.36], hair], [[0, 1.72, -0.12], [0.42, 0.1, 0.42], color]] },
  mohawk: { name: 'Mohawk', parts: (color) => [[[0, 1.7, -0.06], [0.18, 0.42, 0.74], color]] },
  cap: { name: 'Cap', parts: (color) => [[[0, 1.58, 0], [0.76, 0.28, 0.7], color], [[0, 1.58, 0.45], [0.62, 0.09, 0.32], color]] },
  straw: { name: 'Straw hat', parts: (color) => [[[0, 1.62, 0], [1.2, 0.09, 1.16], '#e9cf84'], [[0, 1.7, 0], [0.7, 0.12, 0.66], color], [[0, 1.82, 0], [0.66, 0.18, 0.62], '#e9cf84']] },
  wizard: { name: 'Wizard hat', parts: (color) => [[[0, 1.62, 0], [1.08, 0.1, 1.04], color], [[0, 1.72, 0], [0.7, 0.26, 0.66], color], [[0, 1.98, -0.05], [0.44, 0.24, 0.42], color], [[0, 2.22, -0.12], [0.2, 0.22, 0.2], '#f4f1e6']] },
  crown: { name: 'Crown', parts: () => [[[0, 1.66, 0], [0.74, 0.16, 0.68], '#ffc53d'], ...[[-0.3, 0.27], [0.3, 0.27], [-0.3, -0.27], [0.3, -0.27]].map(([x, z]) => [[x, 1.8, z], [0.15, 0.2, 0.15], '#ffc53d'])] },
  tophat: { name: 'Top hat', parts: (color) => [[[0, 1.62, 0], [1, 0.09, 0.96], '#2a2430'], [[0, 1.7, 0], [0.66, 0.14, 0.62], color], [[0, 1.84, 0], [0.64, 0.4, 0.6], '#2a2430']] },
  headband: { name: 'Headband', parts: (color) => [[[0, 1.52, 0], [0.74, 0.16, 0.68], color], [[-0.1, 1.16, -0.38], [0.2, 0.42, 0.1], color]] },
  hood: { name: 'Hood', parts: (color) => [[[0, 1.56, -0.02], [0.8, 0.28, 0.72], color], [[0, 1.05, -0.32], [0.8, 0.6, 0.16], color], [[-0.36, 1.05, -0.08], [0.12, 0.6, 0.52], color], [[0.36, 1.05, -0.08], [0.12, 0.6, 0.52], color]] },
  helmet: { name: 'Builder helmet', parts: () => [[[0, 1.6, 0], [0.8, 0.22, 0.76], '#ffc53d'], [[0, 1.8, 0], [0.24, 0.1, 0.7], '#ffc53d']] },
  beret: { name: 'Beret', parts: (color) => [[[-0.06, 1.66, -0.02], [0.82, 0.16, 0.74], color], [[-0.06, 1.8, -0.02], [0.12, 0.12, 0.12], color]] },
  // The guard with its spear, and the demolisher with its big hammer
  knight: { hidden: true, parts: () => [[[0, 1.5, 0], [0.76, 0.34, 0.7], '#c3cad8'], [[0, 1.84, 0], [0.16, 0.25, 0.5], '#d43c3c'], [[0.62, 0, 0.2], [0.1, 2.3, 0.1], '#7a4c26'], [[0.62, 2.3, 0.2], [0.2, 0.35, 0.12], '#e8ecf5']] },
  wrecker: { hidden: true, parts: () => [[[0, 1.6, 0], [0.8, 0.26, 0.76], '#d43c3c'], [[0.6, 0.3, 0.3], [0.12, 1.7, 0.12], '#7a4c26'], [[0.6, 1.8, 0.3], [0.8, 0.45, 0.45], '#4b4d5c']] }
}

// Worn on the left, the back or the face, because the right hand is for the job
export const accessories = {
  none: { name: 'Nothing', parts: () => [] },
  glasses: { name: 'Glasses', parts: () => [[[-0.16, 1.27, 0.3], [0.24, 0.2, 0.05], '#f4f1e6'], [[0.16, 1.27, 0.3], [0.24, 0.2, 0.05], '#f4f1e6']] },
  backpack: { name: 'Backpack', parts: (color) => [[[0, 0.5, -0.36], [0.6, 0.6, 0.34], color], [[0, 0.95, -0.36], [0.64, 0.16, 0.38], '#7a4c26']] },
  cape: { name: 'Cape', parts: (color) => [[[0, 0.18, -0.27], [0.86, 0.92, 0.1], color], [[0, 1, 0], [0.76, 0.12, 0.48], color]] },
  scarf: { name: 'Scarf', parts: (color) => [[[0, 0.96, 0], [0.8, 0.2, 0.56], color], [[-0.2, 0.6, 0.25], [0.2, 0.4, 0.08], color]] },
  bag: { name: 'Shoulder bag', parts: (color) => [[[-0.56, 0.32, 0.06], [0.24, 0.36, 0.46], color], [[0, 0.72, 0.21], [0.7, 0.1, 0.04], color]] },
  beard: { name: 'Beard', parts: (color, hair) => [[[0, 1, 0.24], [0.56, 0.3, 0.16], hair]] },
  scroll: { name: 'Paper scroll', parts: () => [[[-0.6, 0.45, 0.24], [0.2, 0.5, 0.2], '#f3e3bd'], [[-0.6, 0.64, 0.24], [0.22, 0.1, 0.22], '#d43c3c']] },
  brush: { name: 'Paintbrush', parts: () => [[[-0.6, 0.4, 0.24], [0.09, 0.6, 0.09], '#7a4c26'], [[-0.6, 1, 0.24], [0.18, 0.2, 0.18], '#e5488d']] }
}

// The lists a person can choose from: { outfit: [{ id, name, color }], hat: [...], skin: [...], accessory: [...] }
const listOf = (table) => Object.entries(table).filter(([, option]) => !option.hidden).map(([id, { name, color }]) => ({ id, name, color }))
export const lookOptions = { outfit: listOf(outfits), hat: listOf(hats), skin: listOf(skins), accessory: listOf(accessories) }

// The first three agents and the two workers of the network always look the same
const known = new Map([
  ['Archie', { outfit: 'blue', hat: 'short', skin: 'peach', accessory: 'scroll' }],
  ['Brick', { outfit: 'orange', hat: 'helmet', skin: 'peach', accessory: 'none' }],
  ['Pixel', { outfit: 'teal', hat: 'beret', skin: 'peach', accessory: 'brush' }],
  ['guard', { outfit: 'steel', hat: 'knight', skin: 'peach', accessory: 'none' }],
  ['demolisher', { outfit: 'gold', hat: 'wrecker', skin: 'peach', accessory: 'none' }]
])
const badLook = { outfit: 'shadow', hat: 'hood', skin: 'peach', accessory: 'none' }

export function isLook(look) {
  return Boolean(look) && Object.entries(lookOptions).every(([part, options]) => options.some(({ id }) => id === look[part]))
}

// The look someone chose, or else one worked out from the id. It never depends on the job
export function lookOf(agent) {
  if (agent.bad) return badLook
  if (isLook(agent.look)) return agent.look
  const fixed = known.get(agent.id) ?? known.get(agent.name)
  if (fixed) return fixed
  const choose = chooser(agent.id ?? agent.name)
  return Object.fromEntries(Object.entries(lookOptions).map(([part, options]) => [part, choose(options).id]))
}

export function outfitOf(agent) {
  return outfits[lookOf(agent).outfit].color
}
