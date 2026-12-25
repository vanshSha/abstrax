import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
import {encodeFullTrace, reconstruct, stableSerialize, toTraceState} from './trace-contract-codec.mjs';

const worker = {addEventListener() {}, postMessage() {}};
const context = {self:worker};
runInNewContext(readFileSync(new URL('../dist/java-trace.js', import.meta.url), 'utf8'), context, {filename:'java-trace.js'});

const fixtures = {
  simple: `class Main { public static void main(String[] args) { int a = 1; a++; } }`,
  loops: `class Main { public static void main(String[] args) { int sum = 0; for (int i = 0; i < 300; i++) { sum += i; } } }`,
  'nested loops': `class Main { public static void main(String[] args) { int sum = 0; for (int i = 0; i < 4; i++) { for (int j = 0; j < 5; j++) { sum += i + j; } } } }`,
  recursion: `class Main { static int factorial(int n) { if (n <= 1) return 1; return n * factorial(n - 1); } public static void main(String[] args) { int result = factorial(5); } }`,
  arrays: `class Main { public static void main(String[] args) { int[] values = new int[3]; values[0] = 4; values[1] = values[0] + 2; values[1]++; System.out.println(values[1]); } }`,
  objects: `class Person { int age; } class Main { public static void main(String[] args) { Person first = new Person(); Person second = first; first.age = 20; second.age++; } }`,
  'method calls': `class Main { static int add(int left, int right) { int result = left + right; return result; } public static void main(String[] args) { int answer = add(2, 3); } }`,
  'console output': `class Main { public static void main(String[] args) { System.out.println("first"); System.out.println("second"); } }`,
  strings: `class Main { public static void main(String[] args) { String text = "Hi"; text += "!"; System.out.println(text); } }`,
};

function difference(expected, actual, path = '') {
  if (stableSerialize(expected) === stableSerialize(actual)) return null;
  if (Array.isArray(expected) && Array.isArray(actual)) {
    if (expected.length !== actual.length) return `${path}.length: expected ${expected.length}, got ${actual.length}`;
    for (let index = 0; index < expected.length; index++) {
      const found = difference(expected[index], actual[index], `${path}[${index}]`);
      if (found) return found;
    }
  } else if (expected && actual && typeof expected === 'object' && typeof actual === 'object') {
    for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)].sort())) {
      if (!Object.hasOwn(expected, key)) return `${path}.${key}: extra value ${stableSerialize(actual[key])}`;
      if (!Object.hasOwn(actual, key)) return `${path}.${key}: missing value`;
      const found = difference(expected[key], actual[key], path ? `${path}.${key}` : key);
      if (found) return found;
    }
  }
  return `${path}: expected ${stableSerialize(expected)}, got ${stableSerialize(actual)}`;
}

function visibleLoopState(loops, stepIndex) {
  return loops.map(loop => ({id:loop.id, line:loop.line, condition:loop.condition,
    names:loop.names, rows:loop.rows.filter(row => row.startStep <= stepIndex)}));
}

test('TraceState matches every existing full snapshot at every recorded step', () => {
  let statesChecked = 0;
  let checkpointsChecked = 0;
  for (const [name, source] of Object.entries(fixtures)) {
    const result = context.traceJava(source);
    assert.equal(result.diagnostic, undefined, `${name}: ${result.diagnostic?.message}`);
    assert.equal(result.error, undefined, `${name}: ${result.error}`);
    assert.ok(result.steps.length > 0, `${name}: expected recorded steps`);
    const encoded = encodeFullTrace(result);
    checkpointsChecked += encoded.checkpoints.length;
    assert.equal(encoded.checkpoints[0].stepIndex, 0, `${name}: missing step-zero checkpoint`);
    assert.equal(stableSerialize(encoded.loops), stableSerialize(result.loops ?? []), `${name}: complete loop records differ`);
    for (let step = 0; step < result.steps.length; step++) {
      const expected = toTraceState(result.steps[step]);
      const actual = reconstruct(encoded, step);
      const fieldDifference = difference(expected, actual);
      assert.equal(fieldDifference, null, `${name}, step ${step}: ${fieldDifference}`);
      const loopDifference = difference(visibleLoopState(result.loops ?? [], step), visibleLoopState(encoded.loops, step));
      assert.equal(loopDifference, null, `${name}, step ${step}, loop state: ${loopDifference}`);
      statesChecked++;
    }
    // The same stored trace must also support nonsequential timeline jumps and Previous/Next.
    for (const step of [result.steps.length - 1, 0, Math.floor(result.steps.length / 2), 1, result.steps.length - 1]) {
      const fieldDifference = difference(toTraceState(result.steps[step]), reconstruct(encoded, step));
      assert.equal(fieldDifference, null, `${name}, timeline step ${step}: ${fieldDifference}`);
    }
    if (name === 'loops') assert.ok(encoded.checkpoints.length > 1, 'large loop should exercise periodic checkpoints');
  }
  assert.ok(statesChecked > 1000, 'expected a substantial parity sample');
  console.log(`Exact trace parity passed: ${statesChecked} states across ${Object.keys(fixtures).length} fixtures; ${checkpointsChecked} checkpoints.`);
});
