import { calculateGraphPositions } from "./fb-graph-engine.js";

self.onmessage = ({ data: topology }) => {
  const positions = calculateGraphPositions(topology);
  self.postMessage(positions, [positions.buffer]);
};
