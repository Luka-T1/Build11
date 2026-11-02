// Web Worker: the simulation runs in the background so the UI never stalls
import { runReplications } from './simulation.js';

self.onmessage = (e) => {
  const { id, scene, design, opts, reps } = e.data;
  try {
    const res = runReplications(scene, design, opts, reps, (p) => self.postMessage({ id, progress: p }));
    self.postMessage({ id, result: res });
  } catch (err) {
    self.postMessage({ id, error: err.message || String(err) });
  }
};
