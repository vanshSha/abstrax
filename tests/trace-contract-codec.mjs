// Run the same reference codec used by the development visualizer.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const context = {structuredClone};
runInNewContext(readFileSync(new URL('../dist/trace-contract.js', import.meta.url), 'utf8'), context);
export const {CHECKPOINT_INTERVAL, clone, stableSerialize, toTraceState, applyTraceDelta,
  encodeFullTrace, reconstruct} = context.TraceContract;
