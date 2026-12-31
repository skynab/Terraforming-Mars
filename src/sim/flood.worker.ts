import { solve, type Task } from './flood.ts'

// Runs the slow part of the flood away from the page, so the map keeps moving.
onmessage = ({ data }: MessageEvent<Task>) => {
  const solved = solve(data)
  const { unmelted, reach, sooner, lakes } = solved
  const parts = [unmelted, reach, sooner, lakes.cells, lakes.levels, lakes.depths]
  postMessage(solved, { transfer: parts.map((part) => part.buffer as ArrayBuffer) })
}
