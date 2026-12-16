// Calculates every node of a model for a given set of input values.
//
// Outcome: its value (number, input or formula).
// Chance:  expected = sum of prob × child value; its own value formula may use "expected".
// Decision: the best child (lowest for objective min, highest for max).

import { compile } from './expr.js';

const EPS = 1e-9;

export class EvalError extends Error {}

export function evaluate(model, values) {
  const val = (id) => (values && values.has(id) ? values.get(id) : model.defaults.get(id));
  const nodeValue = new Map();
  const nodeProb = new Map();
  const inProgress = new Set();
  const issues = [];

  const lookupFor = (expected) => (name) => {
    if (name === 'expected') return expected;
    const dot = name.indexOf('.');
    if (dot > 0) {
      const node = model.byVar.get(name.slice(0, dot));
      const what = name.slice(dot + 1);
      if (!node) throw new EvalError(`Unknown name "${name}"`);
      if (what === 'prob') return probOf(node);
      if (what === 'weight') return weightOf(node);
      throw new EvalError(`Unknown name "${name}"`);
    }
    const p = model.paramById.get(name);
    if (p && p.shared) return val(name);
    const node = model.byVar.get(name);
    if (node) return valueOf(node);
    throw new EvalError(`Unknown name "${name}"`);
  };

  const guard = (key, fn) => {
    if (inProgress.has(key)) throw new EvalError(`Circular reference involving "${key}"`);
    inProgress.add(key);
    try { return fn(); } finally { inProgress.delete(key); }
  };

  const num = (src, expected) => (typeof src === 'number' ? src : compile(src).evaluate(lookupFor(expected)));

  function weightOf(node) {
    if (node.weightSrc == null) return NaN;
    if (typeof node.weightSrc === 'number') return val(node.var + '.weight');
    return guard(node.var + '.weight', () => num(node.weightSrc));
  }

  function probOf(node) {
    if (nodeProb.has(node.var)) return nodeProb.get(node.var);
    const parent = node.parent;
    if (!parent || parent.type !== 'chance') return 1;
    const p = guard(node.var + '.prob', () => {
      const sibs = parent.children;
      if (sibs.some((s) => s.weightSrc != null)) {
        const total = sibs.reduce((s, c) => s + weightOf(c), 0);
        return total > 0 ? weightOf(node) / total : 0;
      }
      if (node.probSrc === 'remainder') {
        return 1 - sibs.filter((s) => s !== node).reduce((s, c) => s + probOf(c), 0);
      }
      if (typeof node.probSrc === 'number') return val(node.var + '.prob');
      return num(node.probSrc);
    });
    nodeProb.set(node.var, p);
    return p;
  }

  function valueOf(node) {
    if (nodeValue.has(node.var)) return nodeValue.get(node.var).value;
    const r = guard(node.var, () => {
      if (node.type === 'outcome') {
        const v = typeof node.valueSrc === 'number' ? val(node.var) : num(node.valueSrc);
        return { value: v };
      }
      if (node.type === 'decision') {
        const kids = node.children.map((c) => ({ node: c, value: valueOf(c) }));
        let best = kids[0];
        kids.forEach((k) => {
          if (model.objective === 'min' ? k.value < best.value - EPS : k.value > best.value + EPS) best = k;
        });
        return { value: best.value, best: best.node };
      }
      const terms = node.children.map((c) => ({ node: c, prob: probOf(c), value: valueOf(c) }));
      const expected = terms.reduce((s, t) => s + t.prob * t.value, 0);
      const sum = terms.reduce((s, t) => s + t.prob, 0);
      if (Math.abs(sum - 1) > 1e-7) issues.push({ node, text: `Chances under "${node.label}" add up to ${+(sum * 100).toPrecision(6)}%, not 100%.` });
      terms.forEach((t) => { if (t.prob < -EPS) issues.push({ node: t.node, text: `The chance of "${t.node.label}" is below 0% (${+(t.prob * 100).toPrecision(4)}%).` }); });
      let v = expected;
      if (typeof node.valueSrc === 'number') v = val(node.var);
      else if (typeof node.valueSrc === 'string') v = num(node.valueSrc, expected);
      return { value: v, expected, terms };
    });
    nodeValue.set(node.var, r);
    return r.value;
  }

  let fatal = null;
  try {
    valueOf(model.root);
    model.nodes.forEach((n) => { valueOf(n); probOf(n); });
  } catch (e) {
    fatal = e.message;
  }
  model.nodes.forEach((n) => {
    const r = nodeValue.get(n.var);
    if (r && !Number.isFinite(r.value)) issues.push({ node: n, text: `"${n.label}" has no finite value (check for division by zero).` });
  });

  const options = model.options.map((o) => ({ node: o, value: nodeValue.has(o.var) ? nodeValue.get(o.var).value : NaN }));
  const ranked = options.slice().sort((a, b) => (model.objective === 'min' ? a.value - b.value : b.value - a.value));
  return {
    fatal,
    issues,
    valueOf: (node) => (nodeValue.has(node.var) ? nodeValue.get(node.var) : { value: NaN }),
    probOf: (node) => (nodeProb.has(node.var) ? nodeProb.get(node.var) : 1),
    options,
    ranked,
    best: ranked[0],
    next: ranked[1]
  };
}

// The value that each editable input can take.
export function boundsOf(p) {
  if (p.kind === 'prob') return [p.min ?? 0, p.max ?? 1];
  if (p.kind === 'weight') return [p.min ?? 0, p.max ?? Infinity];
  const lo = p.min ?? (p.default > 0 ? 0 : -Infinity);
  const hi = p.max ?? (p.default < 0 ? 0 : Infinity);
  return [lo, hi];
}

// For each input, find the smallest change (other inputs fixed) that makes a
// different option the best. Returns them closest first.
export function findFlips(model, values, limit = 3) {
  const base = evaluate(model, values);
  if (base.fatal || !base.best || !base.next) return [];
  const bestVar = base.best.node.var;
  const results = [];
  const valid = (r) => !r.fatal && !r.issues.some((i) => /below 0%|no finite/.test(i.text));

  for (const p of model.params) {
    const x0 = values.has(p.id) ? values.get(p.id) : p.default;
    const [lo, hi] = boundsOf(p);
    const optsAt = (x) => {
      const v = new Map(values); v.set(p.id, x);
      const r = evaluate(model, v);
      return { r, byVar: new Map(r.options.map((o) => [o.node.var, o.value])) };
    };
    const h = p.kind === 'prob' ? 1e-4 : Math.max(Math.abs(x0) * 1e-4, 1e-4);
    const a = optsAt(x0), b = optsAt(x0 + h);
    let pick = null;
    for (const o of base.options) {
      if (o.node.var === bestVar) continue;
      // gap(x) = value(best) - value(other); the decision changes where it crosses 0
      const gap = (m) => m.get(bestVar) - m.get(o.node.var);
      const g0 = gap(a.byVar), slope = (gap(b.byVar) - g0) / h;
      if (!Number.isFinite(slope) || Math.abs(slope) < 1e-12) continue;
      let x = x0 - g0 / slope;
      // refine with a few secant steps, for inputs that act non-linearly (weights, nested decisions)
      let xa = x0, ga = g0;
      for (let i = 0; i < 12 && Number.isFinite(x); i++) {
        const gx = gap(optsAt(x).byVar);
        if (Math.abs(gx) < 1e-9 * Math.max(1, Math.abs(g0))) break;
        const s = (gx - ga) / (x - xa);
        if (!Number.isFinite(s) || Math.abs(s) < 1e-15) break;
        xa = x; ga = gx; x = x - gx / s;
      }
      if (!Number.isFinite(x) || x < lo - EPS || x > hi + EPS) continue;
      // confirm: just past x, a different option is best and the model is still valid
      const step = Math.max(Math.abs(x - x0) * 1e-6, p.kind === 'prob' ? 1e-9 : 1e-6);
      const past = optsAt(x + Math.sign(x - x0) * step).r;
      if (!valid(past) || !past.best || past.best.node.var === bestVar) continue;
      const delta = x - x0;
      if (!pick || Math.abs(delta) < Math.abs(pick.delta)) pick = { delta, at: x, winner: past.best.node };
    }
    if (pick) {
      const scale = p.kind === 'prob' ? 1 : Math.max(Math.abs(x0), 1);
      results.push({ param: p, from: x0, at: pick.at, dir: pick.delta > 0 ? 'above' : 'below', winner: pick.winner, score: Math.abs(pick.delta) / scale });
    }
  }
  results.sort((u, v) => u.score - v.score);
  return results.slice(0, limit);
}
