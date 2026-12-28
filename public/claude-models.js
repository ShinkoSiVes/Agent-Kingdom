// The Claude models an agent can run on. The model decides which house the agent lives in, and nothing
// else: stars and jobs do not depend on it. Used by the server and by the page
export const claudeModels = [
  { id: 'haiku', name: 'Claude Haiku', house: 'a wooden cottage', hint: 'Fast and cheap. Good for small jobs' },
  { id: 'sonnet', name: 'Claude Sonnet', house: 'a stone house with two floors', hint: 'A good balance for most jobs' },
  { id: 'opus', name: 'Claude Opus', house: 'a manor with a tower', hint: 'The most careful, and uses the most of your limit' }
]

// Agents saved before they could have their own model all ran on this one
export const usualModel = 'sonnet'

export const isClaudeModel = (id) => claudeModels.some((model) => model.id === id)
export const modelName = (id) => claudeModels.find((model) => model.id === id)?.name ?? 'No model'
