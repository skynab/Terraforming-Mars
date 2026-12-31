import type { Solved, Task } from './flood.ts'

/** Works out where the water goes on a thread of its own. */
export function inBackground(task: Task): Promise<Solved> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./flood.worker.ts', import.meta.url), { type: 'module' })
    const finish = () => worker.terminate()
    worker.onmessage = ({ data }: MessageEvent<Solved>) => (finish(), resolve(data))
    worker.onerror = () => (finish(), reject(new Error('The background thread failed')))
    worker.postMessage(task)
  })
}
