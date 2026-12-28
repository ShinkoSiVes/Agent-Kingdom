// Every number that shapes the network lives here, so it can be changed in one place
export const settings = {
  port: 4100,

  stars: {
    start: 10,
    min: 0,
    max: 100,
    blueprintApproved: 5,
    partPassed: 5,
    partFailedHonest: -3,
    partFailedWrongClaim: -5,
    partFailedLied: -15,
    impersonation: -30
  },

  // How many houses fit along the two streets
  maxAgents: 8,

  // After this many failed fixes the agents stop trying and ask the person
  maxFixes: 2,

  // How many windows an agent may open for one step before it has to get on with the work
  maxWindows: 2,

  // How many library topics one agent can remember. Every note costs tokens at each step
  maxTopics: 3,

  // How many orders you can give the guard. Each one is read again with every part
  maxOrders: 5,

  // How long the demolisher can wait, in minutes
  waits: [0, 1, 10, 60, 1440],

  // How long AI-written code may run before it is killed
  codeTimeLimitMs: 4000,

  // A building is a hall when its blueprint has at least this many rules
  hallFromRules: 7,

  modelTimeLimitMs: 180000
}
