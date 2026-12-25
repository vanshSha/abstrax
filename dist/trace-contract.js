"use strict";
// @ts-nocheck
// Development reference codec, shared with the parity tests.
var TraceContract;
(function (TraceContract) {
    // Test-only reference codec for docs/trace-contract.md. Production still uses full snapshots.
    const CHECKPOINT_INTERVAL = 1000;
    function clone(value) { return structuredClone(value); }
    TraceContract.clone = clone;
    function stableSerialize(value) {
        if (value === undefined)
            return 'undefined';
        if (value === null || typeof value !== 'object')
            return JSON.stringify(value);
        if (Array.isArray(value))
            return '[' + value.map(stableSerialize).join(',') + ']';
        return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableSerialize(value[key])).join(',') + '}';
    }
    TraceContract.stableSerialize = stableSerialize;
    const same = (a, b) => stableSerialize(a) === stableSerialize(b);
    function orderedChanges(before, after) {
        const changes = [];
        for (let index = before.length - 1; index >= after.length; index--)
            changes.push({ kind: 'remove', index });
        for (let index = 0; index < after.length; index++) {
            if (index >= before.length)
                changes.push({ kind: 'insert', index, value: clone(after[index]) });
            else if (!same(before[index], after[index]))
                changes.push({ kind: 'set', index, value: clone(after[index]) });
        }
        return changes;
    }
    function applyOrderedChanges(target, changes) {
        for (const change of changes ?? []) {
            if (change.kind === 'remove')
                target.splice(change.index, 1);
            else if (change.kind === 'insert')
                target.splice(change.index, 0, clone(change.value));
            else if (change.kind === 'set')
                target[change.index] = clone(change.value);
            else
                throw new Error('Unknown ordered change: ' + change.kind);
        }
    }
    function toTraceState(snapshot) {
        const fields = ['before', 'line', 'executedLine', 'nextLine', 'variables', 'stack', 'heap', 'memory', 'output', 'conditionEvaluation', 'explanation'];
        const actual = Object.keys(snapshot).sort();
        const expected = [...fields].sort();
        if (!same(actual, expected))
            throw new Error('Full snapshot fields differ from TraceState contract: ' + stableSerialize(actual));
        return Object.fromEntries(fields.map(field => [field, clone(snapshot[field])]));
    }
    TraceContract.toTraceState = toTraceState;
    function deltaBetween(before, after, stepIndex) {
        const delta = { stepIndex };
        for (const field of ['variables', 'stack', 'heap']) {
            const changes = orderedChanges(before[field], after[field]);
            if (changes.length)
                delta[field] = changes;
        }
        const frameChanges = orderedChanges(before.memory.frames, after.memory.frames);
        if (frameChanges.length)
            delta.memoryFrames = frameChanges;
        const heapChanges = orderedChanges(before.memory.heap, after.memory.heap);
        if (heapChanges.length)
            delta.memoryHeap = heapChanges;
        if (!same(before.memory.accesses, after.memory.accesses))
            delta.memoryAccesses = clone(after.memory.accesses);
        if (before.output !== after.output)
            delta.console = after.output.startsWith(before.output)
                ? { kind: 'append', text: after.output.slice(before.output.length) }
                : { kind: 'replace', text: after.output };
        const markerFields = ['before', 'line', 'executedLine', 'nextLine'];
        if (markerFields.some(field => !same(before[field], after[field])))
            delta.markers = Object.fromEntries(markerFields.map(field => [field, clone(after[field])]));
        if (!same(before.conditionEvaluation, after.conditionEvaluation))
            delta.conditionEvaluation = clone(after.conditionEvaluation);
        if (!same(before.explanation, after.explanation))
            delta.explanation = clone(after.explanation);
        return delta;
    }
    function applyTraceDelta(state, delta) {
        for (const field of ['variables', 'stack', 'heap'])
            applyOrderedChanges(state[field], delta[field]);
        applyOrderedChanges(state.memory.frames, delta.memoryFrames);
        applyOrderedChanges(state.memory.heap, delta.memoryHeap);
        if ('memoryAccesses' in delta)
            state.memory.accesses = clone(delta.memoryAccesses);
        if (delta.console)
            state.output = delta.console.kind === 'append'
                ? state.output + delta.console.text : delta.console.text;
        if (delta.markers)
            Object.assign(state, clone(delta.markers));
        if ('conditionEvaluation' in delta)
            state.conditionEvaluation = clone(delta.conditionEvaluation);
        if ('explanation' in delta)
            state.explanation = clone(delta.explanation);
        return state;
    }
    TraceContract.applyTraceDelta = applyTraceDelta;
    function encodeFullTrace(result) {
        const states = result.steps.map(toTraceState);
        const checkpoints = [];
        const deltas = [];
        for (let stepIndex = 0; stepIndex < states.length; stepIndex++) {
            if (stepIndex % CHECKPOINT_INTERVAL === 0)
                checkpoints.push({ stepIndex, state: clone(states[stepIndex]) });
            else
                deltas.push(deltaBetween(states[stepIndex - 1], states[stepIndex], stepIndex));
        }
        return { metadata: { formatVersion: 1, recordedSnapshots: states.length, checkpointInterval: CHECKPOINT_INTERVAL },
            checkpoints, deltas, loops: clone(result.loops ?? []) };
    }
    TraceContract.encodeFullTrace = encodeFullTrace;
    function reconstruct(trace, requestedIndex) {
        if (!Number.isInteger(requestedIndex) || requestedIndex < 0 || requestedIndex >= trace.metadata.recordedSnapshots)
            throw new RangeError('Invalid trace step ' + requestedIndex);
        let low = 0, high = trace.checkpoints.length - 1, checkpoint = null;
        while (low <= high) {
            const mid = (low + high) >> 1;
            if (trace.checkpoints[mid].stepIndex <= requestedIndex) {
                checkpoint = trace.checkpoints[mid];
                low = mid + 1;
            }
            else
                high = mid - 1;
        }
        if (!checkpoint)
            throw new Error('Missing step-zero checkpoint');
        const state = clone(checkpoint.state);
        for (let stepIndex = checkpoint.stepIndex + 1; stepIndex <= requestedIndex; stepIndex++) {
            const record = trace.deltas[stepIndex - Math.floor(stepIndex / CHECKPOINT_INTERVAL) - 1];
            if (!record)
                throw new Error('Missing delta at step ' + stepIndex);
            applyTraceDelta(state, record);
        }
        return state;
    }
    TraceContract.reconstruct = reconstruct;
    // Verify sequentially so each delta is applied once during the parity pass.
    function verifyParity(trace, reference) {
        let state, deltaIndex = 0, checkpointIndex = 0;
        for (let index = 0; index < reference.length; index++) {
            if (trace.checkpoints[checkpointIndex]?.stepIndex === index) {
                state = clone(trace.checkpoints[checkpointIndex++].state);
            }
            else {
                const delta = trace.deltas[deltaIndex++];
                if (!delta || delta.stepIndex !== index)
                    throw new Error('Missing delta at step ' + index);
                applyTraceDelta(state, delta);
            }
            const expected = toTraceState(reference[index]);
            for (const field of Object.keys(expected)) {
                if (stableSerialize(state[field]) !== stableSerialize(expected[field]))
                    throw new Error('Trace parity mismatch at step ' + index + ', field ' + field);
            }
        }
    }
    TraceContract.verifyParity = verifyParity;
})(TraceContract || (TraceContract = {}));
