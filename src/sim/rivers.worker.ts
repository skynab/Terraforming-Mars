import { solveRivers, type RiverTask } from './rivers.ts'

onmessage = ({ data }: MessageEvent<RiverTask>) => {
  const rivers = solveRivers(data)
  postMessage(rivers, { transfer: [rivers.cells.buffer as ArrayBuffer, rivers.sizes.buffer as ArrayBuffer] })
}
