import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const context={self:{addEventListener(){},postMessage(){}}};
runInNewContext(readFileSync(new URL('../dist/java-trace.js',import.meta.url),'utf8'),context);
test('Java Integer constants in assignments and conditions',()=>{
 const r=context.traceJava('class Main { public static void main(String[] args) { int max = Integer.MAX_VALUE; int min = Integer.MIN_VALUE; if(max > min) { System.out.println(max); System.out.println(min); } } }');
 assert.equal(r.diagnostic,undefined);
 assert.equal(r.steps.at(-1).output,'2147483647\n-2147483648\n');
});
