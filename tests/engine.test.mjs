// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseModel } from '../public/engine/model.js';
import { evaluate, findFlips } from '../public/engine/evaluate.js';
import { compile } from '../public/engine/expr.js';
import { buildLink, readLink, compressText, decompressText } from '../public/engine/share.js';

const read = (f) => readFileSync(new URL('../public/models/' + f, import.meta.url), 'utf8');
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('formulas: precedence, functions, comparisons', () => {
  const look = (n) => ({ a: 2, b: 3, 'x.prob': 0.25 })[n];
  close(compile('a + b * 2').evaluate(look), 8);
  close(compile('(a + b) * 2').evaluate(look), 10);
  close(compile('-a * b').evaluate(look), -6);
  close(compile('avg(a, b, 4)').evaluate(look), 3);
  close(compile('round(10 / 3, 2)').evaluate(look), 3.33);
  close(compile('if(a > b, 1, 0)').evaluate(look), 0);
  close(compile('1 - x.prob').evaluate(look), 0.75);
  close(compile('a <= 2 and b == 3').evaluate(look), 1);
  assert.throws(() => compile('a +'));
  assert.throws(() => compile('alert(1)'));
  assert.throws(() => compile('a; b'));
});

test('car repair model matches the hand calculation', () => {
  const { model, errors } = parseModel(read('car_repair.yaml'));
  assert.deepEqual(errors, []);
  const r = evaluate(model, new Map());
  assert.equal(r.fatal, null);
  assert.deepEqual(r.issues, []);
  const v = (name) => r.valueOf(model.byVar.get(name)).value;
  close(v('camshaft'), 5050);
  close(v('engine'), 12400);
  close(v('between'), 8725);
  close(v('harder_fix'), 7255);
  close(v('simple_fix'), 1700);
  close(v('diagnostic'), 17838.5);
  close(v('new_car'), 19150);
  close(v('retrofit'), 44150);
  assert.equal(r.best.node.label, 'Proceed with diagnostic');
  assert.equal(r.next.node.label, 'Buy new car');
  close(r.next.value - r.best.value, 1311.5);
});

test('car repair: what could change the decision', () => {
  const { model } = parseModel(read('car_repair.yaml'));
  const flips = findFlips(model, new Map(), 3);
  assert.deepEqual(flips.map((f) => f.param.id), ['replacement_car', 'incoming_repairs', 'selling_price']);
  close(flips[0].at, 23688.5, 1e-3);
  assert.equal(flips[0].dir, 'below');
  close(flips[1].at, 13561.5, 1e-3);
  close(flips[2].at, 11311.5, 1e-3);
  flips.forEach((f) => assert.equal(f.winner.label, 'Buy new car'));
});

test('covid model: weights, remainder, testing cost', () => {
  const { model, errors } = parseModel(read('covid_vaccination.yaml'));
  assert.deepEqual(errors, []);
  const r = evaluate(model, new Map());
  assert.deepEqual(r.issues, []);
  const p = (name) => r.probOf(model.byVar.get(name));
  close(p('vc_infection'), 100 / 123);
  close(p('vitt_death'), 23 / 123);
  close(p('v_ok'), 0.999995);
  close(r.valueOf(model.byVar.get('no_vaccinate')).value, -920);
  close(r.valueOf(model.byVar.get('vaccinate')).value, -1.7666276, 1e-6);
  assert.equal(r.best.node.label, 'Vaccinate');
  close(r.best.value - r.next.value, 918.2333724, 1e-6);
  // half the chance of infection: testing cost now counts for the other half
  const r2 = evaluate(model, new Map([['nv_infection.prob', 0.5]]));
  close(r2.valueOf(model.byVar.get('no_vaccinate')).value, -579.94);
});

test('validation catches common mistakes', () => {
  const bad = `
tree: t
root:
  label: R
  type: decision
  children:
    - label: A
      type: chance
      children:
        - { label: X, prob: remainder, value: 1 }
        - { label: Y, prob: remainder, value: 2 }
    - { label: B, value: unknown_thing + 1 }
`;
  const { model, errors } = parseModel(bad);
  assert.equal(model, null);
  assert.ok(errors.some((e) => /Only one child/.test(e)));
  assert.ok(errors.some((e) => /Unknown name "unknown_thing"/.test(e)));
  const sums = parseModel(`
root:
  label: R
  type: decision
  children:
    - label: A
      type: chance
      children:
        - { label: X, prob: 0.6, value: 1 }
        - { label: Y, prob: 0.6, value: 2 }
    - { label: B, value: 3 }
`);
  const r = evaluate(sums.model, new Map());
  assert.ok(r.issues.some((i) => /add up to 120%/.test(i.text)));
  const cyc = parseModel(`
root:
  label: R
  type: decision
  children:
    - { label: A, var: a, value: b + 1 }
    - { label: B, var: b, value: a + 1 }
`);
  assert.match(evaluate(cyc.model, new Map()).fatal, /Circular/);
});

test('share links round-trip', async () => {
  const yaml = read('covid_vaccination.yaml');
  const code = await compressText(yaml);
  assert.equal(await decompressText(code), yaml);
  assert.ok(code.length < 1200, 'compressed COVID model should be short: ' + code.length);

  const changed = new Map([['replacement_car', 23000], ['harder_fix.prob', 0.8]]);
  const l1 = await buildLink('https://example.org/app/?x=1#y', { kind: 'builtin', id: 'car_repair' }, changed);
  assert.equal(l1, 'https://example.org/app/?tree=car_repair#replacement_car=23000&harder_fix.prob=0.8');
  const back = await readLink(l1);
  assert.deepEqual(back.source, { kind: 'builtin', id: 'car_repair' });
  assert.deepEqual([...back.values], [...changed]);

  const l2 = await buildLink('https://example.org/app/', { kind: 'inline', yaml }, new Map());
  const back2 = await readLink(l2);
  assert.equal(back2.source.yaml, yaml);
  assert.equal(back2.values.size, 0);
});

test('the example in the AI prompt is a valid model', () => {
  const prompt = readFileSync(new URL('../public/ai-prompt.txt', import.meta.url), 'utf8');
  const yaml = /```yaml\n([\s\S]*?)```/.exec(prompt)[1];
  const { model, errors } = parseModel(yaml);
  assert.deepEqual(errors, []);
  const r = evaluate(model, new Map());
  close(r.best.value, 17838.5);
  close(r.next.value - r.best.value, 1311.5);
});

test('the README shows the current AI prompt', () => {
  const prompt = readFileSync(new URL('../public/ai-prompt.txt', import.meta.url), 'utf8').trim();
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const block = /````text\n([\s\S]*?)\n````/.exec(readme);
  assert.ok(block, 'README has a ````text block');
  assert.equal(block[1].trim(), prompt);
});

test('built-in index lists files that exist and parse', () => {
  const index = JSON.parse(read('index.json'));
  for (const b of index) {
    const { model, errors } = parseModel(read(b.file));
    assert.deepEqual(errors, [], b.file);
    assert.equal(model.id, b.id);
  }
});
