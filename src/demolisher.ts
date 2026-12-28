import { cp, mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { EventLog } from './log.ts'
import type { Project } from './types.ts'

// Tears down finished buildings. It only moves when you send it, and follows your standing orders:
// whether to keep a copy first, and how long to wait in case you change your mind
export class Demolisher {
  private readonly log: EventLog
  private readonly folder: string | null
  private readonly timers = new Map<string, NodeJS.Timeout>()

  constructor(log: EventLog, folder: string | null) {
    this.log = log
    this.folder = folder
    // The clock keeps running while the server is closed
    for (const project of log.state.projects.values()) if (project.tearDownAt) this.waitFor(project)
  }

  async send(projectId: string): Promise<void> {
    const project = this.finished(projectId)
    const { waitMinutes } = this.log.state.orders.demolisher
    if (!waitMinutes) return this.tearDown(projectId)
    if (project.tearDownAt) throw new Error('The demolisher is already waiting for this one')
    this.log.add({ type: 'project.doomed', projectId, tearDownAt: new Date(Date.now() + waitMinutes * 60_000).toISOString(), why: 'You told the demolisher to wait first, so you can still change your mind' })
    this.waitFor(project)
  }

  // You changed your mind in time
  spare(projectId: string, why = 'You changed your mind'): void {
    if (!this.log.state.projects.get(projectId)?.tearDownAt) throw new Error('The demolisher is not waiting for this one')
    this.stopWaiting(projectId)
    this.log.add({ type: 'project.doomed', projectId, tearDownAt: null, why })
  }

  // Stop everyone also means the demolisher
  spareAll(): void {
    for (const { id, tearDownAt } of this.log.state.projects.values()) if (tearDownAt) this.spare(id, 'You stopped everyone')
  }

  async tearDown(projectId: string): Promise<void> {
    const { id, title } = this.finished(projectId)
    const { keepCopy } = this.log.state.orders.demolisher
    this.stopWaiting(id)
    // Said first, so nobody can start changing the building while its files are going away
    this.log.add({ type: 'project.status', projectId, status: 'demolished', kept: keepCopy, why: keepCopy ? `A copy of ${title} is kept, so you can bring it back` : `You sent the demolisher. The files of ${title} are deleted` })
    try {
      if (keepCopy) await this.move(id, 'projects', 'archive')
      else await this.remove(id, 'projects')
    } catch (error) {
      this.log.add({ type: 'project.status', projectId, status: 'done', why: `The files of ${title} could not be moved, so it still stands` })
      throw error
    }
  }

  async bringBack(projectId: string): Promise<void> {
    const { id, title } = this.kept(projectId)
    await this.move(id, 'archive', 'projects')
    this.log.add({ type: 'project.status', projectId, status: 'done', why: `You brought ${title} back from its copy` })
  }

  async deleteCopy(projectId: string): Promise<void> {
    const { id, title } = this.kept(projectId)
    await this.remove(id, 'archive')
    this.log.add({ type: 'project.status', projectId, status: 'demolished', kept: false, why: `You deleted the copy of ${title}` })
  }

  private finished(projectId: string): Project {
    const project = this.log.state.projects.get(projectId)
    if (project?.status !== 'done') throw new Error('Only a finished building can be torn down')
    return project
  }

  private kept(projectId: string): Project {
    const project = this.log.state.projects.get(projectId)
    if (project?.status !== 'demolished' || !project.kept) throw new Error('There is no copy of this project')
    return project
  }

  private waitFor({ id, tearDownAt }: Project): void {
    const left = Math.max(0, Date.parse(tearDownAt!) - Date.now())
    const timer = setTimeout(() => {
      // While agents are changing the building, it waits another minute
      if (this.log.state.projects.get(id)?.status === 'building') return this.waitFor({ ...this.log.state.projects.get(id)!, tearDownAt: new Date(Date.now() + 60_000).toISOString() })
      this.tearDown(id).catch((error) => console.error(error))
    }, left)
    timer.unref()
    this.timers.set(id, timer)
  }

  private stopWaiting(projectId: string): void {
    clearTimeout(this.timers.get(projectId))
    this.timers.delete(projectId)
  }

  // Tests keep the kingdom in memory, and then there are no files
  private async move(id: string, from: string, to: string): Promise<void> {
    if (!this.folder) return
    await mkdir(join(this.folder, to), { recursive: true })
    const [old, next] = [join(this.folder, from, id), join(this.folder, to, id)]
    // Windows refuses to move a folder while one of its files is being read. Copying still works then
    await rename(old, next).catch(async () => {
      await cp(old, next, { recursive: true })
      await rm(old, { recursive: true, force: true, maxRetries: 3 })
    })
  }

  private async remove(id: string, from: string): Promise<void> {
    if (this.folder) await rm(join(this.folder, from, id), { recursive: true, force: true, maxRetries: 3 })
  }
}
