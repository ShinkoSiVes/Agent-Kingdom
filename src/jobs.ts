import type { Job } from './types.ts'

// Every project has the first three jobs, and a backend when data must be saved. Any agent can be given any of them, and what it may do
// comes from the job it was given, not from the agent
export const jobs: Record<Job, { name: string; allowedTo: string[]; words: RegExp }> = {
  plan: { name: 'planning', allowedTo: ['Write the blueprint', 'Pick partners', 'Raise scrolls'], words: /plan|analy|architect|blueprint|requirement|spec\b|specs\b|organi[sz]/i },
  code: { name: 'coding', allowedTo: ['Object to the blueprint', 'Write the code'], words: /cod(e|ing)|program|logic|algorithm|math|developer|engineer|debug/i },
  'front-end': { name: 'making pages', allowedTo: ['Make the page'], words: /front.?end|page|design|\bui\b|\bux\b|css|html|layout|visual|interface|style|web/i },
  backend: { name: 'the server', allowedTo: ['Write the server part'], words: /back.?end|server|database|\bapis?\b|sav(ed|ing) data|storage/i }
}

// Which jobs suit what someone wrote under "good at". Plain word matching, so it costs no tokens
export function jobsThatFit(goodAt: string): Job[] {
  return (Object.keys(jobs) as Job[]).filter((job) => jobs[job].words.test(goodAt))
}
