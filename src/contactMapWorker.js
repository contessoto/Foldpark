import { buildContactMap } from './contactMapMath.js';

self.onmessage = ({ data }) => {
  try {
    const result = buildContactMap(data.xyz, data.chromosome);
    self.postMessage(result, [result.occupied.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
