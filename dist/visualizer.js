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

"use strict";
(() => {
    const source = document.querySelector('#java-source');
    const run = document.querySelector('#visualize-run');
    const code = document.querySelector('#trace-source');
    const status = document.querySelector('#trace-status');
    const error = document.querySelector('#trace-error');
    const workerUrl = document.querySelector('#java-worker').href;
    const buttons = Array.from(document.querySelectorAll('[data-action]'));
    // The editable text and its syntax layer share the same scroll position.
    const editor = document.createElement('div');
    editor.className = 'code-editor';
    source.before(editor);
    const gutter = document.createElement('div');
    gutter.className = 'editor-gutter';
    const viewport = document.createElement('div');
    viewport.className = 'editor-viewport';
    const highlight = document.createElement('pre');
    highlight.className = 'editor-highlight';
    highlight.setAttribute('aria-hidden', 'true');
    editor.append(gutter, viewport);
    viewport.append(highlight, source);
    function highlightEditor() {
        highlight.replaceChildren();
        gutter.replaceChildren();
        const lines = source.value.split('\n');
        const pattern = /(\/\/.*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:class|public|private|protected|static|void|int|char|boolean|String|new|return|if|else|for|while|switch|case|default|break|this|null|true|false)\b|\b\d+\b)/g;
        lines.forEach((line, i) => {
            const row = document.createElement('div');
            row.className = 'editor-line';
            let last = 0;
            for (const match of line.matchAll(pattern)) {
                row.append(document.createTextNode(line.slice(last, match.index)));
                const token = document.createElement('span');
                token.className = match[0].startsWith('//') ? 'syntax-comment' : /^["']/.test(match[0]) ? 'syntax-string' : 'syntax-keyword';
                token.textContent = match[0];
                row.append(token);
                last = match.index + match[0].length;
            }
            row.append(document.createTextNode(line.slice(last) || (line ? '' : ' ')));
            row.dataset.line = String(i + 1);
            highlight.append(row);
            const number = document.createElement('button');
            number.type = 'button';
            number.textContent = String(i + 1);
            number.setAttribute('aria-label', 'Toggle breakpoint on line ' + (i + 1));
            number.setAttribute('aria-pressed', String(breakpoints.has(i + 1)));
            number.onclick = () => {
                if (breakpoints.has(i + 1))
                    breakpoints.delete(i + 1);
                else
                    breakpoints.add(i + 1);
                number.setAttribute('aria-pressed', String(breakpoints.has(i + 1)));
            };
            gutter.append(number);
        });
    }
    source.addEventListener('scroll', () => {
        highlight.style.transform = 'translate(' + -source.scrollLeft + 'px,' + -source.scrollTop + 'px)';
        gutter.scrollTop = source.scrollTop;
    });
    source.addEventListener('input', highlightEditor);
    source.addEventListener('click', () => {
        cursorLine = source.value.slice(0, source.selectionStart).split('\n').length;
        document.querySelector('#cursor-status').textContent = 'Cursor · line ' + cursorLine;
        render();
    });
    let activeDiagnostic;
    function publishDiagnostic(d) {
        activeDiagnostic = d;
        window.dispatchEvent(new CustomEvent('abstrax-diagnostic', { detail: d ?? null }));
        error.replaceChildren();
        error.hidden = !d;
        if (!d)
            return;
        error.dataset.category = d.category;
        const heading = document.createElement('h2');
        heading.textContent = 'Execution stopped';
        const category = document.createElement('p');
        category.className = 'diagnostic-category';
        category.textContent = d.category + ' · ' + d.title;
        const location = document.createElement('p');
        location.className = 'diagnostic-location';
        location.textContent = 'Line ' + d.line + ' · Column ' + d.column;
        const message = document.createElement('p');
        message.textContent = d.message;
        const excerpt = document.createElement('pre');
        const line = source.value.split('\n')[d.line - 1] ?? '';
        const prefix = line.slice(0, d.column - 1).replace(/[^\t]/g, ' ');
        excerpt.textContent = line + '\n' + prefix + '^'.repeat(Math.max(1, Math.min(d.length, 80)));
        error.append(heading, category, location, message, excerpt);
        if (d.suggestion) {
            const suggestion = document.createElement('p');
            suggestion.textContent = 'Suggestion · ' + d.suggestion;
            error.append(suggestion);
        }
        const jump = document.createElement('button');
        jump.type = 'button';
        jump.textContent = 'Jump to line';
        jump.onclick = () => {
            window.dispatchEvent(new CustomEvent('abstrax-jump-diagnostic', { detail: d }));
            if (!document.querySelector('.monaco-workspace')) {
                const rows = source.value.split('\n');
                const start = rows.slice(0, d.line - 1).reduce((n, row) => n + row.length + 1, 0) + d.column - 1;
                source.focus();
                source.setSelectionRange(start, start + d.length);
            }
        };
        error.append(jump);
        if (traceLimitReached && trace.length) {
            const last = trace[trace.length - 1];
            const details = document.createElement('div');
            details.className = 'trace-limit-details';
            const title = document.createElement('h3');
            title.textContent = 'Last recorded state';
            const count = document.createElement('p');
            count.textContent = 'Recorded steps: 10,0000 · Last executed line: ' + (last.executedLine ?? last.line);
            const variables = document.createElement('pre');
            variables.textContent = 'Variables\n' + (last.variables.map(([name, value]) => name + ' = ' + value).join('\n') || 'No local variables');
            const stack = document.createElement('pre');
            stack.textContent = 'Stack\n' + (last.stack.map(frame => frame.label + ' · ' +
                [...frame.args, ...frame.locals].map(([name, value]) => name + ' = ' + value).join(', ')).join('\n') || 'No active frames');
            const heap = document.createElement('pre');
            heap.textContent = 'Heap\n' + (last.memory.heap.map(item => item.type + ' #' + item.id + ' · ' +
                (item.fields?.map(([name, value]) => name + ' = ' + value.text).join(', ') ??
                    item.cells?.map((value, i) => '[' + i + '] = ' + value.text).join(', ') ?? '')).join('\n') || 'No objects');
            details.append(title, count, variables, stack, heap);
            error.append(details);
        }
    }
    let trace = [];
    // Explicit opt-in on local development servers only.
    const useTraceContract = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
        new URLSearchParams(location.search).get('traceContract') === '1';
    let calls = [];
    let index = 0;
    let loops = [];
    let selectedLoop = 0;
    const loopPanel = document.querySelector('.loop-panel');
    const loopSelect = document.querySelector('#loop-select');
    const loopTable = document.querySelector('#loop-table');
    const loopControls = document.querySelector('.loop-page-controls');
    const pagePrevious = document.querySelector('#loop-page-previous');
    const pageNext = document.querySelector('#loop-page-next');
    const pageStatus = document.querySelector('#loop-page-status');
    const LOOP_PAGE_SIZE = 200;
    let loopPageStart = 0;
    let traceLimitReached = false;
    pagePrevious.onclick = () => { loopPageStart = Math.max(0, loopPageStart - LOOP_PAGE_SIZE); renderLoopTable(); };
    pageNext.onclick = () => { loopPageStart += LOOP_PAGE_SIZE; renderLoopTable(); };
    function renderLoopTable() {
        const loop = loops[selectedLoop];
        loopTable.replaceChildren();
        if (!loop)
            return;
        const caption = document.createElement('caption');
        caption.textContent = 'Line ' + loop.line + ' · ' + loop.condition;
        // Show the last change in the body, falling back to the loop's update clause.
        const lastChanges = loop.rows.map(row => {
            const bodyChanges = row.changes.filter(change => !change.loopUpdate);
            return bodyChanges[bodyChanges.length - 1] ?? row.changes[row.changes.length - 1];
        });
        const changes = Array.from(new Set(lastChanges.flatMap(change => change ? [change.expression] : [])));
        const headings = ['Iteration', ...loop.names, 'Condition: ' + loop.condition, 'Output', ...changes.map(change => 'After ' + change)];
        const head = document.createElement('thead');
        const header = document.createElement('tr');
        for (const heading of headings) {
            const cell = document.createElement('th');
            cell.scope = 'col';
            cell.textContent = heading;
            header.append(cell);
        }
        head.append(header);
        const body = document.createElement('tbody');
        loopPageStart = Math.min(loopPageStart, Math.max(0, Math.floor((loop.rows.length - 1) / LOOP_PAGE_SIZE) * LOOP_PAGE_SIZE));
        loopControls.hidden = loop.rows.length <= LOOP_PAGE_SIZE;
        pagePrevious.disabled = loopPageStart === 0;
        pageNext.disabled = loopPageStart + LOOP_PAGE_SIZE >= loop.rows.length;
        pageStatus.textContent = 'Iterations ' + (loopPageStart + 1) + '–' +
            Math.min(loopPageStart + LOOP_PAGE_SIZE, loop.rows.length) + ' of ' + loop.rows.length;
        for (let rowIndex = loopPageStart; rowIndex < Math.min(loopPageStart + LOOP_PAGE_SIZE, loop.rows.length); rowIndex++) {
            const row = loop.rows[rowIndex];
            if (row.conditionStep === undefined || row.conditionStep > index)
                continue;
            const tr = document.createElement('tr');
            tr.dataset.rowIndex = String(rowIndex);
            const first = document.createElement('th');
            first.scope = 'row';
            const jump = document.createElement('button');
            jump.type = 'button';
            jump.textContent = row.condition ? String(row.iteration) : 'Exit';
            jump.setAttribute('aria-label', row.condition ? 'Go to iteration ' + row.iteration : 'Go to loop exit');
            jump.onclick = () => { pause(); index = row.startStep; render(); };
            first.append(jump);
            tr.append(first);
            const values = new Map(row.values);
            const change = lastChanges[rowIndex];
            const cells = [
                ...loop.names.map(name => values.get(name) ?? '—'),
                row.condition ? 'True' : 'False',
                (trace[Math.min(index, row.endStep)]?.output.slice(trace[row.startStep]?.output.length ?? 0) ?? '').replace(/\n$/, '') || '—',
                ...changes.map(expression => row.endStep <= index && change?.expression === expression ? change.after : '—')
            ];
            for (const value of cells) {
                const cell = document.createElement('td');
                cell.textContent = value;
                tr.append(cell);
            }
            body.append(tr);
        }
        loopTable.append(caption, head, body);
        highlightLoopRow();
    }
    function highlightLoopRow() {
        const loop = loops[selectedLoop];
        if (!loop)
            return;
        Array.from(loopTable.tBodies[0]?.rows ?? []).forEach((tr, i) => {
            const row = loop.rows[Number(tr.dataset.rowIndex)];
            const active = !!row && index >= row.startStep && index <= row.endStep;
            tr.classList.toggle('loop-active', active);
            const button = tr.querySelector('button');
            if (active)
                button?.setAttribute('aria-current', 'step');
            else
                button?.removeAttribute('aria-current');
        });
    }
    function setLoops(next) {
        loops = next;
        selectedLoop = 0;
        loopPageStart = traceLimitReached && loops[0]
            ? Math.floor((loops[0].rows.length - 1) / LOOP_PAGE_SIZE) * LOOP_PAGE_SIZE : 0;
        loopPanel.hidden = !loops.length;
        loopSelect.replaceChildren(...loops.map((loop, i) => {
            const option = document.createElement('option');
            option.value = String(i);
            option.textContent = 'Loop ' + (i + 1) + ' · line ' + loop.line;
            return option;
        }));
        document.querySelector('.loop-picker').hidden = loops.length < 2;
        renderLoopTable();
    }
    loopSelect.onchange = () => {
        selectedLoop = Number(loopSelect.value);
        loopPageStart = 0;
        renderLoopTable();
    };
    document.querySelector('#run-loop-example').onclick = () => {
        source.value = `class Main {
    public static void main(String[] args) {
        int a = 10;
        int b = 0;
        while (b < a) {
            System.out.println(b);
            b++;
            a--;
        }
    }
}`;
        run.click();
    };
    let timer;
    let executedRow;
    let nextRow;
    function renderCondition(step) {
        const container = document.querySelector('#condition-details');
        const detail = step?.conditionEvaluation;
        if (!detail) {
            container.textContent = 'Step through an if, loop or switch to see its evaluation.';
            return;
        }
        const expression = document.createElement('p');
        expression.className = 'condition-expression';
        expression.textContent = 'Line ' + detail.line + ' · ';
        const parts = detail.expression.split(/(\b[A-Za-z_$][\w$]*\b)/);
        for (const part of parts) {
            const token = document.createElement('span');
            token.textContent = part;
            const binding = step?.variables.find(([name]) => name === part);
            if (binding) {
                token.className = 'expression-token';
                token.title = part + ' = ' + binding[1];
            }
            expression.append(token);
        }
        const wrap = document.createElement('div');
        wrap.className = 'condition-table-wrap';
        const table = document.createElement('table');
        const head = document.createElement('thead');
        const header = document.createElement('tr');
        for (const label of ['Left operand', 'Operator', 'Right operand', 'Result']) {
            const cell = document.createElement('th');
            cell.scope = 'col';
            cell.textContent = label;
            header.append(cell);
        }
        head.append(header);
        const body = document.createElement('tbody');
        function addNode(node, nested = false) {
            if (nested) {
                const labelRow = document.createElement('tr');
                const label = document.createElement('th');
                label.colSpan = 4;
                label.scope = 'row';
                label.className = 'condition-subexpression';
                label.textContent = node.expression;
                labelRow.append(label);
                body.append(labelRow);
            }
            const row = document.createElement('tr');
            const values = node.operator
                ? [node.left ?? '—', node.operator, node.right ?? '—', node.result]
                : [node.result.startsWith('Skipped') ? '—' : node.result, '—', '—', node.result];
            for (const value of values) {
                const cell = document.createElement('td');
                cell.textContent = value;
                row.append(cell);
            }
            body.append(row);
            node.children?.forEach(child => addNode(child, true));
        }
        addNode(detail.root);
        table.append(head, body);
        wrap.append(table);
        const action = document.createElement('p');
        const label = document.createElement('strong');
        label.textContent = 'Next action · ';
        action.append(label, detail.action);
        container.replaceChildren(expression, wrap, action);
    }
    document.querySelector('#run-condition-example').onclick = () => {
        source.value = `class Main {
    public static void main(String[] args) {
        int b = 5;
        int a = 5;
        if (b < a && (a > 0 || b == 0)) {
            System.out.println("Enter");
        } else {
            System.out.println("Condition is false");
        }
        switch (b) {
            case 5 -> System.out.println("Five");
            default -> System.out.println("Other");
        }
    }
}`;
        run.click();
    };
    function renderExplanation(step) {
        const container = document.querySelector('#trace-explanation');
        const detail = step?.explanation;
        if (!detail) {
            container.textContent = step ? 'The method is ready. Move to the next step to execute a statement.' :
                'Run the code to see an explanation for each step.';
            return;
        }
        const list = document.createElement('dl');
        const entries = [
            ['Current line', String(detail.line)],
            ['Operation', detail.operation],
            ['Expression', detail.expression]
        ];
        if (detail.previous !== undefined)
            entries.push(['Previous value', detail.previous]);
        if (detail.updated !== undefined)
            entries.push(['Updated value', detail.updated]);
        for (const [label, value] of entries) {
            const row = document.createElement('div');
            const term = document.createElement('dt');
            const description = document.createElement('dd');
            term.textContent = label;
            description.textContent = value;
            row.append(term, description);
            list.append(row);
        }
        const explanation = document.createElement('p');
        explanation.textContent = detail.explanation;
        container.replaceChildren(list, explanation);
        for (const operation of detail.stringOperations ?? []) {
            const item = document.createElement('div');
            const text = document.createElement('p');
            text.textContent = operation.operation + ' · ' + operation.expression + ' · Line ' + operation.line + ', column ' + operation.column;
            const values = document.createElement('p');
            values.textContent = 'Inputs: ' + operation.inputs.join(', ') + ' → Result: ' + operation.result;
            const message = document.createElement('p');
            message.textContent = operation.explanation;
            item.append(text, values, message);
            container.append(item);
        }
    }
    const memoryLayout = document.querySelector('.memory-layout');
    const memoryFrames = document.querySelector('#memory-frames');
    const memoryObjects = document.querySelector('#memory-objects');
    const connections = document.querySelector('.memory-connections');
    const svgNS = 'http://www.w3.org/2000/svg';
    let connectionRequest = 0;
    function drawConnections() {
        cancelAnimationFrame(connectionRequest);
        connectionRequest = requestAnimationFrame(() => {
            connections.replaceChildren();
            const narrow = matchMedia('(max-width: 760px)').matches;
            const bounds = memoryLayout.getBoundingClientRect();
            if (!bounds.width || !bounds.height)
                return;
            connections.setAttribute('viewBox', '0 0 ' + bounds.width + ' ' + bounds.height);
            const defs = document.createElementNS(svgNS, 'defs');
            const marker = document.createElementNS(svgNS, 'marker');
            for (const [key, value] of Object.entries({ id: 'memory-arrow', markerWidth: '7', markerHeight: '7',
                refX: '6', refY: '3', orient: 'auto', markerUnits: 'userSpaceOnUse' }))
                marker.setAttribute(key, value);
            const tip = document.createElementNS(svgNS, 'path');
            tip.setAttribute('d', 'M0 0 L6 3 L0 6 Z');
            tip.setAttribute('fill', 'currentColor');
            marker.append(tip);
            defs.append(marker);
            connections.append(defs);
            for (const ref of memoryLayout.querySelectorAll('[data-memory-ref]')) {
                const target = memoryObjects.querySelector('[data-object-id="' + ref.dataset.memoryRef + '"]');
                if (!target)
                    continue;
                const from = ref.getBoundingClientRect();
                const to = target.getBoundingClientRect();
                const x1 = from.right - bounds.left;
                const y1 = from.top + from.height / 2 - bounds.top;
                const y2 = to.top + Math.min(20, to.height / 2) - bounds.top;
                const inHeap = !!ref.closest('.memory-heap');
                const x2 = (inHeap || narrow ? to.right : to.left) - bounds.left;
                const bend = inHeap || narrow ? bounds.width - 3 : (x1 + x2) / 2;
                const path = document.createElementNS(svgNS, 'path');
                path.setAttribute('d', 'M' + x1 + ' ' + y1 + ' C' + bend + ' ' + y1 + ' ' + bend + ' ' + y2 + ' ' + x2 + ' ' + y2);
                path.setAttribute('fill', 'none');
                path.setAttribute('stroke', 'currentColor');
                path.setAttribute('stroke-width', '1.3');
                path.setAttribute('marker-end', 'url(#memory-arrow)');
                connections.append(path);
            }
        });
    }
    function renderMemory(step, previous) {
        const memory = step?.memory;
        if (!memory) {
            memoryFrames.textContent = 'Run code to view active frames.';
            memoryObjects.textContent = 'No objects yet.';
            connections.replaceChildren();
            return;
        }
        const priorFrames = new Map(previous?.memory.frames.map(frame => [frame.id, frame]));
        const priorHeap = new Map(previous?.memory.heap.map(item => [item.id, item]));
        function valueNode(value) {
            if (value.ref === undefined) {
                const text = document.createElement('span');
                text.className = 'memory-value';
                text.textContent = value.text;
                return text;
            }
            const link = document.createElement('button');
            link.type = 'button';
            link.className = 'memory-reference';
            link.dataset.memoryRef = String(value.ref);
            link.textContent = '→ #' + value.ref;
            link.setAttribute('aria-label', 'Go to ' + value.text);
            link.onclick = () => {
                const target = memoryObjects.querySelector('[data-object-id="' + value.ref + '"]');
                target?.focus({ preventScroll: true });
                target?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
            };
            return link;
        }
        function bindingRow(name, value, old) {
            const row = document.createElement('div');
            row.className = 'memory-binding';
            const label = document.createElement('span');
            label.className = 'memory-name';
            label.textContent = name;
            row.append(label, valueNode(value));
            if (old && (old.text !== value.text || old.ref !== value.ref))
                row.classList.add('memory-changed');
            return row;
        }
        const cards = memory.frames.map((frame, index) => {
            const prior = priorFrames.get(frame.id);
            const card = document.createElement('section');
            card.className = 'memory-card';
            card.classList.toggle('memory-current', index === 0);
            card.classList.toggle('memory-new', !prior);
            const title = document.createElement('h4');
            title.textContent = frame.label;
            card.append(title);
            {
                const badge = document.createElement('span');
                badge.className = 'memory-badge';
                badge.textContent = index === 0 ? 'Active' : 'Waiting';
                card.append(badge);
            }
            for (const [label, values, oldValues] of [
                ['Arguments', frame.args, prior?.args], ['Local variables', frame.locals, prior?.locals]
            ]) {
                const heading = document.createElement('h5');
                heading.textContent = label;
                card.append(heading);
                if (!values.length) {
                    const empty = document.createElement('p');
                    empty.className = 'memory-empty';
                    empty.textContent = 'None';
                    card.append(empty);
                }
                else {
                    const old = new Map(oldValues);
                    values.forEach(([name, value]) => card.append(bindingRow(name, value, old.get(name))));
                }
            }
            return card;
        });
        if (cards.length)
            memoryFrames.replaceChildren(...cards);
        else
            memoryFrames.textContent = 'No active methods.';
        const objects = memory.heap.map(item => {
            const prior = priorHeap.get(item.id);
            const card = document.createElement('section');
            card.className = 'memory-card memory-object';
            card.dataset.objectId = String(item.id);
            card.tabIndex = -1;
            card.classList.toggle('memory-new', !prior);
            const title = document.createElement('h4');
            title.textContent = item.type + ' #' + item.id;
            card.append(title);
            if (item.fields) {
                const old = new Map(prior?.fields);
                if (!item.fields.length) {
                    const empty = document.createElement('p');
                    empty.className = 'memory-empty';
                    empty.textContent = 'No instance fields';
                    card.append(empty);
                }
                item.fields.forEach(([name, value]) => card.append(bindingRow(name, value, old.get(name))));
            }
            if (item.cells) {
                const cells = document.createElement('div');
                cells.className = 'memory-cells';
                if (!item.cells.length) {
                    const empty = document.createElement('p');
                    empty.className = 'memory-empty';
                    empty.textContent = 'Empty array';
                    card.append(empty);
                }
                item.cells.forEach((value, index) => {
                    const cell = document.createElement('div');
                    cell.className = 'memory-cell';
                    const accessed = memory.accesses.some(access => access.id === item.id && access.index === index);
                    cell.classList.toggle('memory-accessed', accessed);
                    const old = prior?.cells?.[index];
                    cell.classList.toggle('memory-changed', !!old && (old.text !== value.text || old.ref !== value.ref));
                    const label = document.createElement('span');
                    label.className = 'memory-index';
                    label.textContent = '[' + index + ']' + (accessed ? ' · Accessed' : '');
                    cell.append(label, valueNode(value));
                    cells.append(cell);
                });
                card.append(cells);
            }
            return card;
        });
        if (objects.length)
            memoryObjects.replaceChildren(...objects);
        else
            memoryObjects.textContent = 'No objects yet.';
        drawConnections();
    }
    if (typeof ResizeObserver !== 'undefined')
        new ResizeObserver(drawConnections).observe(memoryLayout);
    window.addEventListener('resize', drawConnections);
    document.querySelector('#run-memory-example').onclick = () => {
        source.value = `class Main {
    public static void main(String[] args) {
        Person p1 = new Person("Vansh");
        Person p2 = p1;
        p2.name = "Vansh Sharma";
    }
}

class Person {
    String name;
    Person(String name) {
        this.name = name;
    }
}`;
        run.click();
    };
    function renderCalls(step) {
        const container = document.querySelector('#recursion-tree');
        const visible = calls.filter(call => call.startStep <= index);
        if (!step || !visible.length) {
            container.textContent = 'Run code to see its call tree.';
            return;
        }
        const children = new Map();
        visible.forEach(call => {
            const siblings = children.get(call.parentId) ?? [];
            siblings.push(call);
            children.set(call.parentId, siblings);
        });
        const activeId = step.stack[0]?.id;
        const stackIds = new Set(step.stack.map(frame => frame.id));
        function branch(parentId) {
            const list = document.createElement('ul');
            for (const call of children.get(parentId) ?? []) {
                const item = document.createElement('li');
                const card = document.createElement('div');
                card.className = 'recursion-call';
                const active = call.id === activeId;
                const finished = call.endStep !== undefined && call.endStep <= index;
                card.classList.toggle('recursion-active', active);
                card.classList.toggle('recursion-returned', finished);
                if (active)
                    card.setAttribute('aria-current', 'step');
                const title = document.createElement('span');
                title.className = 'recursion-label';
                title.textContent = call.label + '(' + call.args.map(([name, value]) => name + ' = ' + value).join(', ') + ')';
                const state = document.createElement('span');
                state.className = 'recursion-state';
                state.textContent = finished ? 'Returned · ' + call.returnValue : active ? 'Active' :
                    stackIds.has(call.id) ? 'Waiting' : 'Stopped';
                const identity = document.createElement('span');
                identity.className = 'recursion-id';
                identity.textContent = 'Call ' + call.id + (call.recursive ? ' · Recursive' : '');
                card.append(identity, title, state);
                item.append(card);
                if (children.has(call.id))
                    item.append(branch(call.id));
                list.append(item);
            }
            return list;
        }
        container.replaceChildren(branch(null));
    }
    document.querySelector('#run-recursion-example').onclick = () => {
        source.value = `class Main {
    public static void main(String[] args) {
        System.out.println(factorial(4));
    }

    static int factorial(int n) {
        if (n <= 1) {
            return 1;
        }
        return n * factorial(n - 1);
    }
}`;
        run.click();
    };
    let mode = 'beginner';
    let dsaCounts = [];
    function indexOperations() {
        dsaCounts = [];
        let comparisons = 0, accesses = 0, swaps = 0;
        const pending = new Map();
        trace.forEach((current, i) => {
            accesses += current.memory.accesses.length;
            if (current.conditionEvaluation && !current.before && (i === 0 || trace[i - 1].before))
                comparisons++;
            let swap;
            if (i > 0)
                for (const item of current.memory.heap) {
                    if (!item.cells)
                        continue;
                    const old = trace[i - 1].memory.heap.find(h => h.id === item.id)?.cells;
                    if (!old)
                        continue;
                    const changed = item.cells.map((v, j) => old[j]?.text !== v.text ? j : -1).filter(j => j >= 0);
                    for (const j of changed) {
                        const prior = pending.get(item.id);
                        if (prior && prior.index !== j && prior.before === item.cells[j].text && prior.after === old[j].text) {
                            swaps++;
                            swap = 'Exchanged indices ' + prior.index + ' and ' + j;
                            pending.delete(item.id);
                        }
                        else
                            pending.set(item.id, { index: j, before: old[j].text, after: item.cells[j].text });
                    }
                }
            dsaCounts.push({ comparisons, accesses, swaps, swap });
        });
    }
    const workspace = document.querySelector('.workspace');
    const modePicker = document.createElement('div');
    modePicker.className = 'mode-picker';
    modePicker.setAttribute('role', 'group');
    modePicker.setAttribute('aria-label', 'Learning mode');
    const descriptions = {
        beginner: 'Guided explanations and simple variable changes',
        developer: 'Detailed runtime state and debugger controls',
        dsa: 'Array operations, comparisons and algorithm progress'
    };
    const suggestion = document.createElement('button');
    suggestion.type = 'button';
    suggestion.className = 'mode-suggestion';
    const modeButtons = new Map();
    for (const choice of ['beginner', 'developer', 'dsa']) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = choice === 'dsa' ? 'DSA' : choice[0].toUpperCase() + choice.slice(1);
        button.title = descriptions[choice];
        button.setAttribute('aria-description', descriptions[choice]);
        button.onclick = () => selectMode(choice);
        modeButtons.set(choice, button);
        modePicker.append(button);
    }
    const modeStorageKey = 'abstrax-learning-mode';
    function selectMode(choice, focusSelector = true) {
        if (mode === choice) {
            if (focusSelector)
                modeButtons.get(choice)?.focus({ preventScroll: true });
            return;
        }
        mode = choice;
        workspace.dataset.mode = choice;
        modeButtons.forEach((button, key) => button.setAttribute('aria-pressed', String(key === choice)));
        suggestion.hidden = true;
        // Only update mode-specific visibility. Playback and editor state stay in place.
        for (const panel of document.querySelectorAll('.trace-explanation,.debugger-controls,.debugger-help,#cursor-status')) {
            panel.inert = choice === 'beginner';
        }
        for (const panel of document.querySelectorAll('.learning-pane')) {
            const visible = panel.dataset.pane === choice;
            panel.dataset.active = String(visible);
            panel.inert = !visible;
            panel.setAttribute('aria-hidden', String(!visible));
        }
        try {
            localStorage.setItem(modeStorageKey, choice);
        }
        catch { /* Storage can be unavailable. */ }
        if (focusSelector)
            modeButtons.get(choice)?.focus({ preventScroll: true });
    }
    suggestion.onclick = () => selectMode(suggestMode(source.value));
    function suggestMode(code) {
        if (/\[|\b(?:for|while)\s*\(/.test(code))
            return 'dsa';
        if (/\bnew\s+|\b(?:static\s+)?(?:int|void|boolean|String)\s+(?!main\b)\w+\s*\(/.test(code))
            return 'developer';
        return 'beginner';
    }
    function suggest() {
        const proposed = suggestMode(source.value);
        suggestion.textContent = 'Suggested · ' + (proposed === 'dsa' ? 'DSA' : proposed[0].toUpperCase() + proposed.slice(1));
        suggestion.hidden = proposed === mode;
    }
    function renderGuidance(step) {
        const message = document.querySelector('#beginner-message');
        const detail = step?.explanation;
        if (!detail)
            message.textContent = 'Run the code to start the guided explanation.';
        else if (detail.previous !== undefined && detail.updated !== undefined)
            message.textContent = detail.expression + ' changed the value. Value before: ' + detail.previous + '. Value after: ' + detail.updated + '.';
        else if (step?.conditionEvaluation) {
            const condition = step.conditionEvaluation;
            message.textContent = condition.expression + ' is ' + condition.root.result.toLowerCase() + '. ' + condition.action;
        }
        else
            message.textContent = detail.explanation;
        const panel = document.querySelector('#dsa-arrays');
        const arrays = step?.memory.heap.filter(item => item.cells) ?? [];
        const previous = trace[index - 1];
        let swapped = false;
        panel.replaceChildren(...arrays.map(item => {
            const card = document.createElement('section');
            card.className = 'dsa-array';
            const title = document.createElement('h3');
            title.textContent = item.type + ' #' + item.id;
            const cells = document.createElement('div');
            cells.className = 'memory-cells';
            const old = previous?.memory.heap.find(h => h.id === item.id)?.cells;
            const changed = [];
            item.cells.forEach((value, i) => {
                if (old?.[i] && old[i].text !== value.text)
                    changed.push(i);
            });
            if (changed.length === 2 && old &&
                old[changed[0]].text === item.cells[changed[1]].text &&
                old[changed[1]].text === item.cells[changed[0]].text)
                swapped = true;
            item.cells.forEach((value, i) => {
                const cell = document.createElement('div');
                cell.className = 'memory-cell';
                const accessed = step?.memory.accesses.some(a => a.id === item.id && a.index === i);
                cell.classList.toggle('memory-accessed', !!accessed);
                cell.classList.toggle('memory-changed', changed.includes(i));
                const label = document.createElement('span');
                label.className = 'memory-index';
                label.textContent = '[' + i + ']';
                const text = document.createElement('span');
                text.textContent = value.text;
                cell.append(label, text);
                cells.append(cell);
            });
            card.append(title, cells);
            return card;
        }));
        const { comparisons = 0, accesses = 0, swaps = 0, swap } = dsaCounts[index] ?? {};
        document.querySelector('#dsa-event').textContent = swap ?? (swapped ? 'Two array values exchanged positions.' :
            step?.conditionEvaluation ? step.conditionEvaluation.expression + ' · ' + step.conditionEvaluation.root.result :
                detail?.explanation ?? 'Run code to inspect array operations.');
        const pointers = step?.memory.frames[0]?.locals.filter(([name, value]) => /^(i|j|k|left|right|mid|low|high|index|start|end)$/i.test(name) && /^\d+$/.test(value.text)) ?? [];
        const pointerText = pointers.map(([name, value]) => name + ' = ' + value.text).join(' · ');
        if (pointerText)
            document.querySelector('#dsa-event').textContent += ' · Indices ' + pointerText;
        document.querySelector('#dsa-metrics').textContent =
            'Condition checks ' + comparisons + ' · Array accesses ' + accesses + ' · Observed swaps ' + swaps;
        const progress = document.querySelector('#dsa-progress');
        progress.max = Math.max(1, trace.length - 1);
        progress.value = index;
    }
    function render() {
        const step = trace[index];
        window.dispatchEvent(new CustomEvent('abstrax-editor-state', { detail: {
                next: step?.nextLine ?? null, done: step?.executedLine ?? null, breakpoints: Array.from(breakpoints)
            } }));
        buttons.forEach(button => {
            const action = button.dataset.action;
            if (action === 'play')
                button.textContent = timer === undefined ? 'Play' : 'Pause';
            button.disabled = (!step && !(action === 'reset' && activeDiagnostic)) || (action === 'previous' && index === 0) ||
                (['next', 'play', 'into', 'over', 'out', 'cursor'].includes(action ?? '') && index === trace.length - 1) ||
                (action === 'pause' && timer === undefined) || (action === 'out' && !step?.stack.length) || (action === 'cursor' && cursorLine === null);
        });
        for (const row of highlight.children) {
            const line = Number(row.dataset.line);
            row.classList.toggle('editor-next', line === step?.nextLine);
            row.classList.toggle('editor-done', line === step?.executedLine);
        }
        executedRow?.classList.remove('just-executed');
        nextRow?.removeAttribute('aria-current');
        executedRow = step?.executedLine == null ? undefined : code.children[step.executedLine - 1];
        nextRow = step?.nextLine == null ? undefined : code.children[step.nextLine - 1];
        executedRow?.classList.add('just-executed');
        nextRow?.setAttribute('aria-current', 'step');
        if (step) {
            const markers = [step.executedLine == null ? '' : 'Just executed: line ' + step.executedLine,
                step.nextLine == null ? '' : 'Next to execute: line ' + step.nextLine].filter(Boolean);
            status.textContent = [traceLimitReached ? 'Execution stopped · ' + trace.length + ' recorded steps' : 'Step ' + (index + 1) + ' of ' + trace.length, ...markers].join(' · ');
        }
        timeline.disabled = !step;
        timeline.max = String(Math.max(0, trace.length - 1));
        timeline.value = String(index);
        timeline.setAttribute('aria-valuetext', 'Step ' + (index + 1) + ' of ' + trace.length);
        renderLoopTable();
        renderGuidance(step);
        renderCondition(step);
        renderExplanation(step);
        const finished = !!step && index === trace.length - 1 && !step.memory.frames.length;
        const displayStep = finished ? [...trace].reverse().find(s => s.memory.frames.length) ?? step : step;
        renderWatches(displayStep);
        const memoryDetails = document.querySelector('#guided-memory');
        if (memoryDetails?.open)
            renderMemory(displayStep, trace[index - 1]);
        if (finished) {
            const badge = document.querySelector('.memory-current .memory-badge');
            if (badge)
                badge.textContent = 'Returned · final snapshot';
        }
        document.querySelector('#memory-title').textContent = finished ? 'Conceptual Java Memory Model · Final snapshot' : 'Conceptual Java Memory Model';
        renderCalls(step);
        const panels = {
            variables: displayStep?.variables.map(([name, value]) => name + ' = ' + value).join('\n'),
            console: step?.output
        };
        for (const [id, text] of Object.entries(panels)) {
            document.querySelector('#trace-' + id).textContent = text || (id === 'console' ? 'Console output will appear here.' : 'Run the code to inspect variables.');
        }
    }
    function pause() {
        window.clearInterval(timer);
        timer = undefined;
    }
    const breakpoints = new Set();
    let cursorLine = null;
    const speed = document.querySelector('#playback-speed');
    const timeline = document.querySelector('#execution-timeline');
    const watches = [];
    highlightEditor();
    window.addEventListener('abstrax-cursor', event => {
        cursorLine = event.detail;
        document.querySelector('#cursor-status').textContent = 'Cursor · line ' + cursorLine;
        const cursorButton = buttons.find(b => b.dataset.action === 'cursor');
        if (cursorButton)
            cursorButton.disabled = !trace[index] || index === trace.length - 1;
    });
    window.addEventListener('abstrax-breakpoint', event => {
        const line = event.detail;
        if (breakpoints.has(line))
            breakpoints.delete(line);
        else
            breakpoints.add(line);
        window.dispatchEvent(new CustomEvent('abstrax-editor-state', { detail: {
                next: trace[index]?.nextLine ?? null, done: trace[index]?.executedLine ?? null, breakpoints: Array.from(breakpoints)
            } }));
    });
    const heading = document.querySelector('.visualizer > h1');
    const workspaceHeader = document.createElement('div');
    workspaceHeader.className = 'workspace-header';
    heading.before(workspaceHeader);
    workspaceHeader.append(heading, modePicker, suggestion, status, document.querySelector('[data-action="reset"]'));
    const memoryPanel = document.querySelector('.memory-panel');
    const guidedLayout = memoryPanel.querySelector('.memory-layout');
    const disclosure = document.createElement('details');
    disclosure.id = 'guided-memory';
    const summary = document.createElement('summary');
    summary.textContent = 'Stack and heap';
    guidedLayout.before(disclosure);
    disclosure.append(summary, guidedLayout);
    disclosure.addEventListener('toggle', () => {
        if (!disclosure.open)
            return;
        const step = trace[index];
        const finished = !!step && index === trace.length - 1 && !step.memory.frames.length;
        const display = finished ? [...trace].reverse().find(s => s.memory.frames.length) ?? step : step;
        renderMemory(display, trace[index - 1]);
    });
    // Mount the mode panes once. A shared grid reserves their maximum height.
    const paneDeck = document.createElement('div');
    paneDeck.className = 'learning-pane-deck';
    const summaryPanel = document.querySelector('.beginner-summary');
    const dsaPanel = document.querySelector('.dsa-panel');
    const developerPane = document.createElement('div');
    developerPane.className = 'developer-pane';
    developerPane.append(document.querySelector('.watch-panel'), document.querySelector('.recursion-panel'));
    summaryPanel.before(paneDeck);
    for (const [pane, name] of [[summaryPanel, 'beginner'], [developerPane, 'developer'], [dsaPanel, 'dsa']]) {
        pane.classList.add('learning-pane');
        pane.dataset.pane = name;
        paneDeck.append(pane);
    }
    disclosure.open = true;
    let savedMode = null;
    try {
        savedMode = localStorage.getItem(modeStorageKey);
    }
    catch { /* Storage can be unavailable. */ }
    const initialMode = savedMode === 'developer' || savedMode === 'dsa' ? savedMode : 'beginner';
    // Initialize visibility without moving keyboard focus.
    mode = initialMode === 'beginner' ? 'developer' : 'beginner';
    selectMode(initialMode, false);
    modePicker.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
            return;
        event.preventDefault();
        const choices = ['beginner', 'developer', 'dsa'];
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? 2 :
            (choices.indexOf(mode) + (event.key === 'ArrowRight' ? 1 : 2)) % 3;
        selectMode(choices[next]);
    });
    suggest();
    source.addEventListener('input', suggest);
    document.addEventListener('keydown', event => {
        if (!event.altKey || event.ctrlKey || event.metaKey)
            return;
        const actions = { ArrowRight: 'next', ArrowLeft: 'previous', Enter: 'play' };
        const action = actions[event.key];
        const button = action ? buttons.find(b => b.dataset.action === action) : undefined;
        if (button && !button.disabled) {
            event.preventDefault();
            button.click();
        }
    });
    function startPlayback() {
        pause();
        timer = window.setInterval(() => {
            if (index >= trace.length - 1) {
                pause();
                render();
                return;
            }
            index++;
            if (trace[index].before && breakpoints.has(trace[index].line))
                pause();
            if (index === trace.length - 1)
                pause();
            render();
        }, 650 / Number(speed.value));
    }
    function advance(action) {
        const current = trace[index];
        if (!current)
            return;
        const frameId = current.stack[0]?.id;
        let target = index + 1;
        if (action === 'out') {
            const call = calls.find(call => call.id === frameId);
            target = call?.endStep ?? trace.length - 1;
        }
        else if (action === 'over') {
            // Skip descendant frames and stop when the current statement has completed.
            while (target < trace.length - 1 &&
                ((trace[target].stack[0]?.id !== frameId && trace[target].stack.some(frame => frame.id === frameId)) ||
                    (trace[target].stack[0]?.id === frameId && trace[target].explanation?.operation === 'Method completed')))
                target++;
        }
        else if (action === 'cursor') {
            const found = trace.findIndex((step, i) => i > index && step.before && step.line === cursorLine);
            target = found < 0 ? trace.length - 1 : found;
        }
        // Breakpoints also interrupt Step Over, Step Out and Run to Cursor.
        for (let i = index + 1; i <= target; i++) {
            if (trace[i]?.before && breakpoints.has(trace[i].line)) {
                target = i;
                break;
            }
        }
        index = Math.min(target, trace.length - 1);
    }
    for (const button of buttons) {
        button.onclick = () => {
            const action = button.dataset.action;
            if (action === 'play') {
                if (timer !== undefined)
                    pause();
                else
                    startPlayback();
            }
            else {
                pause();
                if (action === 'previous')
                    index = Math.max(0, index - 1);
                else if (action === 'reset') {
                    index = 0;
                    traceLimitReached = false;
                    if (activeDiagnostic) {
                        publishDiagnostic();
                        status.textContent = 'Run the code to begin.';
                    }
                }
                else if (action !== 'pause')
                    advance(action);
            }
            render();
        };
    }
    speed.onchange = () => { if (timer !== undefined)
        startPlayback(); render(); };
    timeline.oninput = () => { pause(); index = Number(timeline.value); render(); };
    document.querySelector('#watch-form').onsubmit = event => {
        event.preventDefault();
        const input = document.querySelector('#watch-input');
        const expression = input.value.trim();
        if (expression && watches.length < 20 && !watches.includes(expression))
            watches.push(expression);
        input.value = '';
        render();
    };
    function watchValue(expression, step) {
        if (!step?.memory.frames.length)
            return 'Out of scope';
        const tokens = expression.match(/"(?:[^"\\]|\\.)*"|[A-Za-z_$][\w$]*|\d+|===|==|!=|<=|>=|&&|\|\||[.()[\]+*/%<>!\-]/g) ?? [];
        if (tokens.join('') !== expression.replace(/\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/g, ''))
            return 'Unsupported expression';
        let pos = 0;
        function value(v) { return v.ref !== undefined ? { ref: v.ref } : JSON.parse(v.text); }
        const bindings = new Map([...step.memory.frames[0].args, ...step.memory.frames[0].locals]);
        function primary() {
            const token = tokens[pos++];
            if (['!', '-', '+'].includes(token)) {
                const v = primary();
                if (token === '!') {
                    if (typeof v !== 'boolean')
                        throw Error();
                    return !v;
                }
                if (typeof v !== 'number')
                    throw Error();
                return token === '-' ? -v : v;
            }
            let result;
            if (token === '(') {
                result = parse(0);
                if (tokens[pos++] !== ')')
                    throw Error();
            }
            else if (token === 'true' || token === 'false' || token === 'null' || /^\d+$/.test(token ?? '') || token?.startsWith('"'))
                result = JSON.parse(token);
            else {
                const binding = bindings.get(token);
                if (!binding)
                    throw Error();
                result = value(binding);
            }
            while (tokens[pos] === '.' || tokens[pos] === '[') {
                if (!result || typeof result !== 'object')
                    throw Error();
                const object = step.memory.heap.find(item => item.id === result.ref);
                if (!object)
                    throw Error();
                if (tokens[pos++] === '.') {
                    const name = tokens[pos++];
                    if (name === 'length' && object.cells)
                        result = object.cells.length;
                    else {
                        const field = object.fields?.find(([key]) => key === name);
                        if (!field)
                            throw Error();
                        result = value(field[1]);
                    }
                }
                else {
                    const i = parse(0);
                    if (tokens[pos++] !== ']' || typeof i !== 'number' || !Number.isInteger(i) || !object.cells?.[i])
                        throw Error();
                    result = value(object.cells[i]);
                }
            }
            return result;
        }
        const precedence = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };
        function parse(min) {
            let left = primary();
            while ((precedence[tokens[pos]] ?? -1) >= min) {
                const op = tokens[pos++], right = parse(precedence[op] + 1);
                if (op === '==' || op === '!=') {
                    const equal = typeof left === 'object' && left && typeof right === 'object' && right ? left.ref === right.ref : left === right;
                    left = op === '==' ? !!equal : !equal;
                }
                else if (op === '&&' || op === '||') {
                    if (typeof left !== 'boolean' || typeof right !== 'boolean')
                        throw Error();
                    left = op === '&&' ? left && right : left || right;
                }
                else if (op === '+' && (typeof left === 'string' || typeof right === 'string'))
                    left = String(left) + String(right);
                else {
                    if (typeof left !== 'number' || typeof right !== 'number' || ((op === '/' || op === '%') && right === 0))
                        throw Error();
                    switch (op) {
                        case '+':
                            left = (left + right) | 0;
                            break;
                        case '-':
                            left = (left - right) | 0;
                            break;
                        case '*':
                            left = Math.imul(left, right);
                            break;
                        case '/':
                            left = (left / right) | 0;
                            break;
                        case '%':
                            left = (left % right) | 0;
                            break;
                        case '<':
                            left = left < right;
                            break;
                        case '>':
                            left = left > right;
                            break;
                        case '<=':
                            left = left <= right;
                            break;
                        case '>=': left = left >= right;
                    }
                }
            }
            return left;
        }
        try {
            const result = parse(0);
            if (pos !== tokens.length)
                throw Error();
            return result && typeof result === 'object' ? '#' + result.ref : typeof result === 'boolean' ? String(result).toUpperCase() : JSON.stringify(result);
        }
        catch {
            return 'Unavailable or unsupported';
        }
    }
    function renderWatches(step) {
        const container = document.querySelector('#watch-values');
        if (!watches.length) {
            container.textContent = 'No watch expressions added.';
            return;
        }
        container.replaceChildren(...watches.map(expression => {
            const row = document.createElement('div');
            row.className = 'watch-row';
            const label = document.createElement('code');
            label.textContent = expression;
            const value = document.createElement('code');
            value.textContent = watchValue(expression, step);
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = 'Remove';
            remove.setAttribute('aria-label', 'Remove watch ' + expression);
            remove.onclick = () => { watches.splice(watches.indexOf(expression), 1); render(); };
            row.append(label, value, remove);
            return row;
        }));
    }
    function showComplexity(result) {
        const panel = document.querySelector('#complexity-analysis');
        const summary = document.querySelector('#dsa-execution-summary');
        const analysis = result?.complexity;
        panel.hidden = !analysis;
        summary.hidden = !analysis;
        const metrics = document.querySelector('#complexity-metrics');
        const reasons = document.querySelector('#complexity-reasons');
        const limits = document.querySelector('#complexity-limits');
        metrics.replaceChildren();
        reasons.replaceChildren();
        limits.replaceChildren();
        document.querySelector('#complexity-confidence').textContent = '';
        document.querySelector('#dsa-observed').textContent = '';
        if (!analysis || !result)
            return;
        const allCalls = result.calls ?? [];
        const recursiveLabels = new Set(allCalls.filter(c => c.recursive).map(c => c.label));
        const byId = new Map(allCalls.map(c => [c.id, c]));
        let depth = 0;
        for (const call of allCalls) {
            if (!recursiveLabels.has(call.label))
                continue;
            let count = 0, current = call;
            while (current) {
                if (current.label === call.label)
                    count++;
                current = current.parentId === null ? undefined : byId.get(current.parentId);
            }
            depth = Math.max(depth, count);
        }
        const iterations = (result.loops ?? []).reduce((sum, loop) => sum + loop.rows.filter(row => row.condition).length, 0);
        document.querySelector('#dsa-observed').textContent =
            'Completed · ' + result.steps.length + ' steps · ' + iterations + ' iterations · Maximum recursive depth ' + depth;
        const values = [
            ['Time Complexity', analysis.time], ['Space Complexity', analysis.space],
            ['Input Size', analysis.input], ['Loop Growth', analysis.loopGrowth], ['Auxiliary Space', analysis.auxiliary]
        ];
        for (const [label, value] of values) {
            if (!value)
                continue;
            const card = document.createElement('div');
            card.className = 'complexity-metric' + (label === 'Time Complexity' ? ' complexity-dominant' : '');
            const name = document.createElement('span');
            name.textContent = label;
            const content = document.createElement('strong');
            content.textContent = value;
            card.append(name, content);
            metrics.append(card);
        }
        if (!analysis.input) {
            const note = document.createElement('li');
            note.textContent = 'Input size could not be inferred. Complexity is an estimate based on the control flow.';
            reasons.append(note);
        }
        for (const [items, container] of [[analysis.reasons, reasons], [analysis.limitations, limits]]) {
            for (const item of items) {
                const li = document.createElement('li');
                li.textContent = item;
                container.append(li);
            }
        }
        document.querySelector('#complexity-confidence').textContent = 'Analysis confidence · ' + analysis.confidence;
    }
    source.addEventListener('input', () => {
        showComplexity();
        if (activeDiagnostic) {
            publishDiagnostic();
            status.textContent = 'Editor changed. Run again to validate.';
            render();
        }
        if (trace.length)
            status.textContent = 'Editor changed. Run again to trace the updated code.';
    });
    run.onclick = () => {
        pause();
        window.dispatchEvent(new Event('abstrax-sync-editor'));
        highlightEditor();
        cursorLine = null;
        document.querySelector('#cursor-status').textContent = 'No cursor line selected.';
        trace = [];
        traceLimitReached = false;
        showComplexity();
        calls = [];
        setLoops([]);
        index = 0;
        run.disabled = true;
        publishDiagnostic();
        status.textContent = 'Validating Java…';
        const input = source.value;
        code.replaceChildren(...input.split('\n').map((line, index) => {
            const row = document.createElement('div');
            const breakpoint = document.createElement('button');
            breakpoint.type = 'button';
            breakpoint.className = 'breakpoint-button';
            breakpoint.textContent = String(index + 1);
            breakpoint.setAttribute('aria-label', 'Toggle breakpoint on line ' + (index + 1));
            breakpoint.setAttribute('aria-pressed', String(breakpoints.has(index + 1)));
            breakpoint.onclick = () => {
                const line = index + 1;
                if (breakpoints.has(line))
                    breakpoints.delete(line);
                else
                    breakpoints.add(line);
                breakpoint.setAttribute('aria-pressed', String(breakpoints.has(line)));
            };
            const text = document.createElement('code');
            text.textContent = line;
            const gutter = document.createElement('span');
            gutter.className = 'trace-gutter';
            gutter.setAttribute('aria-hidden', 'true');
            text.tabIndex = 0;
            text.setAttribute('role', 'button');
            text.setAttribute('aria-label', 'Select line ' + (index + 1) + ' for Run to Cursor');
            const select = () => {
                cursorLine = index + 1;
                for (const child of code.children)
                    child.classList.remove('cursor-line');
                row.classList.add('cursor-line');
                document.querySelector('#cursor-status').textContent = 'Cursor · line ' + cursorLine;
                render();
            };
            text.onclick = select;
            text.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                select();
            } };
            row.append(gutter, breakpoint, text);
            return row;
        }));
        render();
        const worker = new Worker(workerUrl);
        const receivedSteps = [];
        const timeout = window.setTimeout(() => finish({ steps: [], diagnostic: { category: 'Execution Limit Error', title: 'Time limit reached', message: 'Execution exceeded the time limit.', line: 1, column: 1, length: 1, suggestion: 'Check for an infinite loop or excessive recursion.' } }), 5000);
        function finish(result) {
            window.clearTimeout(timeout);
            worker.terminate();
            run.disabled = false;
            if (source.value !== input) {
                showComplexity();
                status.textContent = 'Editor changed. Run again to analyze the updated code.';
                render();
                return;
            }
            const allSteps = receivedSteps.length ? receivedSteps : result.steps;
            traceLimitReached = !!result.traceLimit;
            trace = (result.traceLimit || (!result.diagnostic && !result.error)) ? allSteps : [];
            // Chunks were sent before the worker filled in upcoming line numbers.
            let upcoming = null;
            for (let i = trace.length - 1; i >= 0; i--) {
                upcoming = trace[i].nextLine ?? upcoming;
                trace[i].nextLine = upcoming;
            }
            if (useTraceContract && trace.length) {
                const reference = trace;
                try {
                    const encoded = TraceContract.encodeFullTrace({ steps: reference, loops: result.loops ?? [] });
                    TraceContract.verifyParity(encoded, reference);
                    // Array-compatible lazy reads preserve existing navigation and renderers.
                    let cachedIndex = -1;
                    let cached;
                    trace = new Proxy(new Array(reference.length), {
                        get(target, property, receiver) {
                            if (typeof property === 'string' && /^(0|[1-9]\d*)$/.test(property)) {
                                const step = Number(property);
                                if (step >= target.length)
                                    return undefined;
                                if (step !== cachedIndex) {
                                    cached = TraceContract.reconstruct(encoded, step);
                                    cachedIndex = step;
                                }
                                return cached;
                            }
                            return Reflect.get(target, property, receiver);
                        }
                    });
                    console.info('Trace contract parity passed', reference.length, 'states');
                }
                catch (failure) {
                    console.error('Trace contract failed for current editor input; using full snapshots.', failure);
                    trace = reference;
                }
            }
            index = traceLimitReached ? Math.max(0, trace.length - 1) : 0;
            showComplexity(result.diagnostic || result.error ? undefined : { ...result, steps: trace });
            indexOperations();
            calls = result.calls ?? [];
            setLoops(result.loops ?? []);
            const problem = result.diagnostic ?? (result.error ? { category: 'Runtime Error', title: 'Execution failed', message: result.error, line: 1, column: 1, length: 1 } : undefined);
            publishDiagnostic(problem);
            status.textContent = problem ? 'Execution stopped' : 'No execution steps recorded.';
            render();
        }
        worker.onmessage = (event) => {
            if (event.data.kind === 'chunk') {
                receivedSteps.push(...event.data.steps);
                return;
            }
            finish(event.data);
        };
        worker.onerror = () => finish({ steps: [], error: 'The Java interpreter could not start. Reload and try again.' });
        worker.postMessage(input);
    };
})();
