import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const context = {self:{addEventListener(){},postMessage(){}}};
runInNewContext(readFileSync(new URL('../dist/java-trace.js',import.meta.url),'utf8'),context);
const run = body => context.traceJava('class Main { public static void main(String[] args) {\n'+body+'\n} }');
const output = result => result.steps.at(-1)?.output;
test('String methods, empty strings and operation details',()=>{
 const r=run('String s="abc"; System.out.println(s.length()); System.out.println(s.charAt(1)); System.out.println(s.substring(1,3)); System.out.println(s.indexOf("b")); System.out.println(s.equals("abc")); System.out.println("".length()); System.out.println(s+"!");');
 assert.equal(r.diagnostic,undefined);
 assert.equal(output(r),'3\nb\nbc\n1\ntrue\n0\nabc!\n');
 const ops=r.steps.flatMap(s=>s.explanation?.stringOperations??[]);
 for(const name of ['String.length','String.charAt','String.substring','String.indexOf','String.equals','String concatenation']){
  const op=ops.find(x=>x.operation===name);assert.ok(op,name);assert.ok(op.line>0&&op.column>0);assert.ok(op.inputs.length);assert.ok(op.explanation);
 }
});
test('loops, conditions and method arguments and returns',()=>{
 const r=context.traceJava('class Main { static String echo(String s){return s.substring(0,1);} public static void main(String[] args){String s=""; for(int i=0;i<3;i++){s+=echo("abc");} if(s.equals("aaa")){System.out.println(s);} } }');
 assert.equal(r.diagnostic,undefined);assert.equal(output(r),'aaa\n');
});
test('invalid indexes and unsupported methods',()=>{
 for(const body of ['String s=""; s.charAt(0);','String s="abc"; s.substring(2,1);']){
  assert.equal(run(body).diagnostic.category,'Runtime Error');
 }
 assert.equal(run('String s="abc"; s.trim();').diagnostic.category,'Unsupported Feature');
 assert.equal(run('String s="abc"; s.charAt("x");').diagnostic.category,'Argument Error');
});
test('large String within limit',()=>{
 const r=run('String s="'+'x'.repeat(3900)+'"; System.out.println(s.length());');
 assert.equal(r.diagnostic,undefined);assert.equal(output(r),'3900\n');
});
test('charAt promotes char to an array index for increment and reads',()=>{
 const r=run('String t="ABA"; int[] need=new int[100]; for(int i=0;i<t.length();i++){need[t.charAt(i)]++;} System.out.println(need[65]); System.out.println(need[66]);');
 assert.equal(r.diagnostic,undefined);
 assert.equal(output(r),'2\n1\n');
});
