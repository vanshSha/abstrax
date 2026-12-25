# Visualize Code trace contract

This is the design contract for a future trace storage change. The production interpreter and interface still use full `TraceStep` snapshots. Production limits remain unchanged.

## Current state to preserve

A reconstructed state must have the same observable fields as the current `TraceStep` in `java-trace.ts`.

```ts
interface TraceState {
  before: boolean
  line: number
  executedLine: number | null
  nextLine: number | null
  variables: [name: string, value: string][]
  stack: FrameSnapshot[]
  heap: string[]
  memory: MemorySnapshot
  output: string
  conditionEvaluation: ConditionEvaluation | null
  explanation: StepExplanation | null
}
```

`FrameSnapshot`, `MemorySnapshot`, `ConditionEvaluation` and `StepExplanation` retain their current shapes. The arrays retain their current order. The `memory.heap` objects retain their IDs, field order, cell order and reference IDs. A field absent from an object is distinct from a field set to `null`. `memory.accesses` belongs to one step and must be cleared explicitly in the next step.

## Versioned wire format

The worker and page must use the same versioned format. A trace for one run is immutable once completed. A new run gets a new ID so late messages from an older worker cannot change the visible trace.

```ts
interface TraceMetadata {
  formatVersion: 1
  runId: string
  sourceHash: string
  executedSteps: number
  recordedSnapshots: number
  renderedTimelineStates: number
  checkpointInterval: 1000
  checkpointCount: number
  estimatedTraceBytes: number
  stopReason: 'completed' | 'trace-limit' | 'memory-limit' | 'time-limit' | 'runtime-error'
}

interface TraceCheckpoint {
  stepIndex: number
  state: TraceState
  estimatedBytes: number
}

type ChangeKind = 'insert' | 'set' | 'remove'
interface OrderedBindingChange<T> {
  kind: ChangeKind
  key: string
  index?: number
  value?: [name: string, value: T]
}
interface OrderedFrameChange {
  kind: ChangeKind
  frameId: number
  index?: number
  value?: FrameSnapshot
}
interface OrderedHeapChange {
  kind: ChangeKind
  objectId: number
  index?: number
  value?: string
}
interface OrderedMemoryFrameChange {
  kind: ChangeKind
  frameId: number
  index?: number
  value?: MemoryFrame
}
interface OrderedMemoryItemChange {
  kind: ChangeKind
  objectId: number
  index?: number
  value?: MemoryItem
  changedCells?: [index: number, value: MemoryValue][]
}

interface TraceDelta {
  stepIndex: number
  variables?: OrderedBindingChange<string>[]
  stack?: OrderedFrameChange[]
  heap?: OrderedHeapChange[]
  memoryFrames?: OrderedMemoryFrameChange[]
  memoryHeap?: OrderedMemoryItemChange[]
  memoryAccesses?: MemorySnapshot['accesses']
  console?: { kind: 'append'; text: string } | { kind: 'replace'; text: string }
  markers?: Pick<TraceState, 'before' | 'line' | 'executedLine' | 'nextLine'>
  conditionEvaluation?: ConditionEvaluation | null
  explanation?: StepExplanation | null
  estimatedBytes: number
}

interface EncodedTrace {
  metadata: TraceMetadata
  checkpoints: TraceCheckpoint[]
  deltas: TraceDelta[]
  calls: CallTrace[]
  loops: LoopTrace[]
  complexity?: ComplexityAnalysis
  diagnostic?: Diagnostic
}
```

Each ordered change identifies a stable key and carries its final index when ordering changes. Binding keys include scope or frame ID. Frame keys use `FrameSnapshot.id`. Heap keys use `MemoryItem.id`. Cell changes use object ID and array index. Changes support `insert`, `set` and `remove`. A replacement contains the complete changed value. They never depend on object identity shared with an earlier snapshot.

The compact `stack` and `heap` display arrays and the structured `memory` representation must both reconstruct exactly. One may eventually be derived from the other, but that is a separate, tested format revision.

## Reconstruction

```ts
function reconstruct(trace: EncodedTrace, requestedIndex: number): TraceState {
  assertIntegerInRange(requestedIndex, 0, trace.metadata.recordedSnapshots - 1)
  const checkpoint = latestCheckpointAtOrBefore(trace.checkpoints, requestedIndex)
  const state = deepClone(checkpoint.state)
  for (const delta of deltasAfterThrough(trace.deltas, checkpoint.stepIndex, requestedIndex)) {
    assert(delta.stepIndex === expectedNextIndex)
    applyOrderedChanges(state, delta)
  }
  return state
}
```

The checkpoint at step 0 is mandatory. Additional checkpoints occur at steps 1,000, 2,000 and so on, counting from zero. A final checkpoint may be added at the last valid step on termination. The nearest checkpoint is found with binary search. A small cache may hold the most recently reconstructed state and its predecessor for smooth Previous and Next behavior. Cache entries are copies and cannot be mutated by rendering.

All `nextLine` values are finalized before publishing a checkpoint or delta. The current worker fills some of them backward after execution, so the encoder must preserve that behavior. If the worker streams before the next line is known, it must emit a later explicit marker correction or delay that record.

## Accounting and safety

Count encoded checkpoint and delta bytes separately. The estimate includes serialized content plus documented indexing overhead and reports both totals to the UI. It is an estimate, not a browser heap measurement. The 64 MB trace budget applies before accepting the next record. If the record would exceed it, stop the worker, retain the last accepted state and report a memory or trace limit diagnostic. Do not emit a partial delta. Keep the existing time and step limits.

Track `executedSteps`, `recordedSnapshots` and `renderedTimelineStates` independently. Timeline rendering must request a bounded window of states. Loop tables already page their rows. The worker remains cancellable and must ignore messages for an obsolete `runId`.

## Parity gate

For every recorded index `i` in the current full-snapshot fixture:

```ts
expect(reconstruct(encode(fullTrace), i)).toStrictEqual(fullTrace[i])
```

Compare nested values and array order, including undefined versus null, output text, active and returned frames, heap references, array cells, accessed indices, condition trees, explanations and both line markers. Also compare random timeline jumps, Previous then Next, Reset after a large trace, and the final valid state at each safety stop. Only replace worker full snapshots after these comparisons pass for large loops, nested loops, recursion, arrays, strings and shared object references.

## Migration stages

1. Define the shared types and codec in one source module used by worker and page.
2. Encode existing full traces, reconstruct every index and run the parity suite.
3. Let the current UI read through a lazy reconstructed-state adapter.
4. Switch the worker to emit checkpoints and deltas.
5. Add measured trace-size accounting and a 64 MB stop.
6. Repeat browser benchmarks, including timeline jumps and Reset on desktop and mobile.
7. Consider any production limit increase only after those results pass.
