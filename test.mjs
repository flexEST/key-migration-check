import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./migrate.mjs', import.meta.url));
const demo = fileURLToPath(new URL('./demo.json', import.meta.url));
const run = path => spawnSync(process.execPath, [cli, path], {encoding:'utf8'});
const inspect = input => {
  const folder = mkdtempSync(join(tmpdir(), 'migration-check-'));
  try {
    const path = join(folder, 'input.json');
    const raw = typeof input === 'string' ? input : JSON.stringify(input);
    writeFileSync(path, raw);
    const r = run(path);
    assert.equal(readFileSync(path, 'utf8'), raw);
    return {...r, report:r.stdout ? JSON.parse(r.stdout) : null};
  } finally { rmSync(folder, {recursive:true,force:true}); }
};
const f = (type, extras={}) => ({type,...extras});
const blocked = (input, code) => {
  const r = inspect(input);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.report.safe, false);
  assert.equal(r.report.proposed, null);
  assert.ok(r.report.issues.some(i => i.code === code));
  return r.report;
};

test('public demo exercises conversion, explicit drop, retain and default', () => {
  const r = run(demo);
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.deepEqual(report.proposed, {animations:true,darkMode:true,density:'compact',fontScale:110});
  assert.deepEqual(report.operations.map(v=>v.kind), ['drop','default','convert','retain','retain']);
});
test('renaming into a populated key blocks even when values agree', () => {
  const r = blocked({source:{x:'integer',y:'integer'},target:{y:f('integer')},settings:{y:3,x:3},rules:{x:{to:'y'}}},'collision');
  assert.deepEqual(r.issues[0].sources, ['x','y']);
});
test('no silent data loss or ignoring unknown values', () => {
  const r=blocked({source:{old:'boolean'},target:{},settings:{old:false,unknown:10}},'unmapped_source');
  assert.deepEqual(r.issues.map(i=>i.code),['unmapped_source','undeclared_source']);
});
test('required field absent but explicit false default works', () => {
  const input={source:{}, target:{next:f('boolean',{required:true})}, settings:{}};
  blocked(input,'missing_required');
  input.target.next.default=false;
  assert.deepEqual(inspect(input).report.proposed,{next:false});
});
test('conversions must be opted into', () => {
  blocked({source:{x:'string'},target:{x:f('integer')},settings:{x:'10'}},'conversion_required');
});
test('rejects leading zeros, negative zero, out-of-range integers', () => {
  for (const v of ['01','-0','9007199254740992','7.0'])
    blocked({source:{x:'string'},target:{x:f('integer')},settings:{x:v},rules:{x:{to:'x',convert:true}}},'lossy_conversion');
});
test('wrong source type cannot be hidden by a default', () => {
  blocked({source:{x:'integer'},target:{x:f('integer',{default:6})},settings:{x:'4'}},'source_type_mismatch');
});
test('malformed rules and duplicate JSON fields (escaped spelling included) fail as invalid input', () => {
  const r = inspect({source:{x:'string'},target:{},settings:{},rules:{x:{to:'missing'}}});
  assert.equal(r.status,2);
  assert.match(r.stderr,/unknown destination/);
  const d = inspect(String.raw`{"source":{},"target":{},"settings":{"x":7,"\u0078":8}}`);
  assert.equal(d.status,2);
  assert.match(d.stderr,/duplicate object key/);
});
test('object magic spellings are own keys, not prototypes', () => {
  const r=inspect('{"source":{"__proto__":"string"},"target":{"__proto__":{"type":"string"}},"settings":{"__proto__":"demo"}}');
  assert.equal(r.status,0,r.stderr);
  assert.equal(Object.getOwnPropertyDescriptor(r.report.proposed,'__proto__').value,'demo');
});
test('changing manifest key insertion order produces identical output', () => {
  const a={source:{b:'string',a:'integer'},target:{b:f('string'),a:f('integer')},settings:{b:'t',a:2}};
  const b={settings:{a:2,b:'t'},target:{a:f('integer'),b:f('string')},source:{a:'integer',b:'string'}};
  assert.equal(inspect(a).stdout,inspect(b).stdout);
});

test('raw fractional or oversized JSON numbers cannot silently round', () => {
  for (const number of ['1.00000000000000000001','-0','9007199254740993','1e0']) {
    const r=inspect('{"source":{"x":"integer"},"target":{"x":{"type":"integer"}},"settings":{"x":'+number+'}}');
    assert.equal(r.status,2);
    assert.match(r.stderr,/canonical safe integers/);
  }
});
