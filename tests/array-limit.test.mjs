import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const context={self:{addEventListener(){},postMessage(){}}};
runInNewContext(readFileSync(new URL('../dist/java-trace.js',import.meta.url),'utf8'),context);
const run=n=>context.traceJava('class Main { public static void main(String[] args) { int[] a = new int['+n+']; System.out.println(a.length); } }');
test('1,000 elements are supported',()=>{
 const r=run(1000);assert.equal(r.diagnostic,undefined);assert.equal(r.steps.at(-1).output,'1000\n');
});
test('1,001 elements exceed the limit',()=>{
 const r=run(1001);assert.equal(r.diagnostic.category,'Array Limit Error');assert.match(r.diagnostic.message,/1,000/);
});
