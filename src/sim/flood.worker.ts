import { solve, type Task } from './flood.ts'

// Runs the slow part of the flood away from the page, so the map keeps moving.
onmessage = ({ data }: MessageEvent<Task>) => {
  const solved = solve(data)
  postMessage(solved, { transfer: [solved.unmelted.buffer, solved.reach.buffer, solved.sooner.buffer] as ArrayBuffer[] })
}
