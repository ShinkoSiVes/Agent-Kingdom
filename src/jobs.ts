import type { Job } from './types.ts'

// Every project has the first three jobs. The backend and deploy jobs come on top when a project
// needs them. Any agent can be given any of them, and what it may do comes from the job it was given
export const jobs: Record<Job, { name: string; does: string; allowedTo: string[]; words: RegExp }> = {
  plan: {
    name: 'planning', does: 'plan the app and its rules',
    allowedTo: ['Write the blueprint', 'Pick partners', 'Raise scrolls'],
    words: /plan|analy|architect|blueprint|requirement|spec\b|specs\b|organi[sz]/i
  },
  code: {
    name: 'coding', does: 'write calculations and logic',
    allowedTo: ['Object to the blueprint', 'Write the code'],
    words: /cod(e|ing)|program|logic|algorithm|math|developer|engineer|debug/i
  },
  'front-end': {
    name: 'making pages', does: 'make the web page people use',
    allowedTo: ['Make the page'],
    words: /front.?end|page|design|\bui\b|\bux\b|css|html|layout|visual|interface|style|web/i
  },
  backend: {
    name: 'the server', does: 'write the server part: saved data and requests',
    allowedTo: ['Write the server part'],
    words: /back.?end|server|database|\bapis?\b|sav(ed|ing) data|storage/i
  },
  deploy: {
    name: 'packing the app', does: 'pack the app, tested and ready for the person to put online',
    allowedTo: ['Write how the app is run'],
    words: /deploy|dev.?ops|docker|hosting|cloud|infrastructure|launch|release/i
  }
}

// Which jobs suit what someone wrote under "good at". Plain word matching, so it costs no tokens
export function jobsThatFit(goodAt: string): Job[] {
  return (Object.keys(jobs) as Job[]).filter((job) => jobs[job].words.test(goodAt))
}
