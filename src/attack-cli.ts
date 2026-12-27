import { attackNames, type AttackName } from './attacks.ts'
import { openKingdom } from './kingdom.ts'

// npm run attack                  runs all three
// npm run attack -- bad-work      runs one
const wanted = process.argv[2] as AttackName | undefined
if (wanted && !attackNames.includes(wanted)) {
  console.error(`Unknown attack "${wanted}". Choose from: ${attackNames.join(', ')}`)
  process.exit(1)
}

const kingdom = openKingdom(null)
for (const name of wanted ? [wanted] : attackNames) {
  const report = await kingdom.attacks.run(name)
  console.log(`\n${report.attack.toUpperCase()}: ${report.blocked ? 'BLOCKED' : 'GOT THROUGH'}`)
  console.log(`  Bad agent  ${report.badAgent}`)
  console.log(`  Tried      ${report.tried}`)
  console.log(`  Response   ${report.response}`)
  console.log(`  Stars      ${report.starsBefore} -> ${report.starsAfter}`)
}
