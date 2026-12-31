import type { Solved, Task } from './flood.ts'
import type { RiverTask, Rivers } from './rivers.ts'

function ask<Answer>(worker: Worker, task: unknown): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const finish = () => worker.terminate()
    worker.onmessage = ({ data }: MessageEvent<Answer>) => (finish(), resolve(data))
    worker.onerror = () => (finish(), reject(new Error('The background thread failed')))
    worker.postMessage(task)
  })
}

/** Works out where the water goes on a thread of its own. */
export const inBackground = async (task: Task) =>
  ask<Solved>(new Worker(new URL('./flood.worker.ts', import.meta.url), { type: 'module' }), task)

/** The same for rivers. */
export const riversInBackground = async (task: RiverTask) =>
  ask<Rivers>(new Worker(new URL('./rivers.worker.ts', import.meta.url), { type: 'module' }), task)
