// Reads a YAML decision model, normalizes it and checks it.
// The result lists every editable value ("param"): shared inputs plus
// numbers written directly on nodes (values, probabilities, weights).

import { load as loadYaml } from '../vendor/js-yaml.mjs';
import { compile, FUNCTION_NAMES, FormulaError } from './expr.js';

const RESERVED = new Set(['expected', 'remainder', 'm', 'tree', 'url', 'true', 'false', 'and', 'or', 'not', ...FUNCTION_NAMES]);
const VAR_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function slug(label) {
  const s = String(label || 'node').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return /^[a-z_]/.test(s) ? s : 'n_' + s;
}

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

export function parseModel(text) {
  const errors = [];
  const warnings = [];
  let doc;
  try {
    doc = loadYaml(text);
  } catch (e) {
    return { model: null, errors: ['The YAML could not be read: ' + (e.reason || e.message) + (e.mark ? ` (line ${e.mark.line + 1})` : '')], warnings };
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { model: null, errors: ['The file must be a YAML mapping with tree, title and root.'], warnings };
  }
  if (!doc.root || typeof doc.root !== 'object') {
    return { model: null, errors: ['The model has no "root" node.'], warnings };
  }

  const objective = doc.objective === 'max' ? 'max' : 'min';
  if (doc.objective && doc.objective !== 'min' && doc.objective !== 'max') {
    warnings.push(`objective should be "min" or "max"; using "min".`);
  }

  const model = {
    id: doc.tree ? String(doc.tree) : slug(doc.title),
    title: doc.title ? String(doc.title) : 'Untitled decision',
    objective,
    unit: doc.unit != null && !/^\[.*\]$/.test(String(doc.unit)) ? String(doc.unit) : '',
    inputs: [],
    nodes: [],
    byVar: new Map(),
    params: [],
    paramById: new Map(),
    root: null,
    options: []
  };

  const usedVars = new Set();
  const claim = (v, what) => {
    if (!VAR_RE.test(v)) { errors.push(`"${v}" is not a valid variable name (${what}). Use letters, digits and _.`); return false; }
    if (RESERVED.has(v)) { errors.push(`"${v}" is a reserved word and can't be used as a variable name (${what}).`); return false; }
    if (usedVars.has(v)) { errors.push(`The variable name "${v}" is used more than once.`); return false; }
    usedVars.add(v);
    return true;
  };

  // Shared inputs
  (Array.isArray(doc.inputs) ? doc.inputs : []).forEach((inp, i) => {
    if (!inp || typeof inp !== 'object' || !inp.var) { errors.push(`Input #${i + 1} needs a "var".`); return; }
    const v = String(inp.var);
    if (!claim(v, 'input')) return;
    const kind = inp.type === 'probability' ? 'prob' : 'value';
    if (!isNum(inp.default)) errors.push(`Input "${v}" needs a numeric default.`);
    const p = {
      id: v, kind, label: String(inp.label || v), default: isNum(inp.default) ? inp.default : 0,
      unit: inp.unit ? String(inp.unit) : '', group: inp.group ? String(inp.group) : '',
      level: inp.level === 'detail' ? 'detail' : 'key', shared: true,
      min: isNum(inp.min) ? inp.min : undefined, max: isNum(inp.max) ? inp.max : undefined
    };
    model.inputs.push(p);
    model.params.push(p);
    model.paramById.set(v, p);
  });

  // Nodes
  const walk = (raw, parent, depth, path) => {
    if (!raw || typeof raw !== 'object') { errors.push(`A node under "${parent ? parent.label : 'root'}" is empty.`); return null; }
    const node = {
      label: String(raw.label != null ? raw.label : 'Untitled'),
      var: raw.var ? String(raw.var) : '',
      depth, parent, path, key: !!raw.key,
      valueSrc: raw.value, probSrc: raw.prob, weightSrc: raw.weight,
      children: []
    };
    if (!node.var) {
      let base = slug(node.label), v = base, n = 2;
      while (usedVars.has(v) || RESERVED.has(v)) v = base + '_' + n++;
      node.var = v;
    }
    claim(node.var, `node "${node.label}"`);
    model.nodes.push(node);
    model.byVar.set(node.var, node);
    const kids = Array.isArray(raw.children) ? raw.children : [];
    kids.forEach((c, i) => { const k = walk(c, node, depth + 1, path.concat(i)); if (k) node.children.push(k); });
    if (node.children.length) {
      const anyChance = node.children.some((c) => c.probSrc != null || c.weightSrc != null);
      node.type = raw.type === 'decision' || raw.type === 'chance' ? raw.type : (anyChance ? 'chance' : 'decision');
    } else {
      node.type = 'outcome';
      if (raw.type && raw.type !== 'outcome') warnings.push(`"${node.label}" is marked ${raw.type} but has no children.`);
      if (node.valueSrc == null) errors.push(`Outcome "${node.label}" needs a value.`);
    }
    return node;
  };
  model.root = walk(doc.root, null, 0, []);
  if (!model.root) return { model: null, errors, warnings };
  if (model.root.type !== 'decision') warnings.push('The root should be a decision node (type: decision) whose children are the options.');
  model.options = model.root.type === 'decision' ? model.root.children : [model.root];

  const ownerOption = (node) => { let n = node; while (n && n.parent && n.parent !== model.root) n = n.parent; return n === model.root ? null : n; };

  // Node-level params and checks
  model.nodes.forEach((node) => {
    node.option = ownerOption(node);
    const parentType = node.parent ? node.parent.type : null;
    const costWord = model.objective === 'min' ? 'cost' : 'value';
    if (isNum(node.valueSrc)) {
      const p = { id: node.var, kind: 'value', label: `${node.label} · ${costWord}`, default: node.valueSrc, node, shared: false, level: node.key ? 'key' : 'detail' };
      model.params.push(p); model.paramById.set(p.id, p);
    } else if (node.valueSrc != null && typeof node.valueSrc !== 'string') {
      errors.push(`The value of "${node.label}" must be a number or a formula.`);
    }
    if (parentType === 'chance') {
      if (node.probSrc != null && node.weightSrc != null) errors.push(`"${node.label}" has both prob and weight; use one.`);
      if (node.probSrc == null && node.weightSrc == null) errors.push(`"${node.label}" is under a chance node and needs a prob or weight.`);
      if (isNum(node.probSrc)) {
        if (node.probSrc < 0 || node.probSrc > 1) errors.push(`The prob of "${node.label}" must be between 0 and 1 (it is ${node.probSrc}). Write 2% as 0.02.`);
        const p = { id: node.var + '.prob', kind: 'prob', label: `${node.label} · chance`, default: node.probSrc, node, shared: false, level: node.key ? 'key' : 'detail' };
        model.params.push(p); model.paramById.set(p.id, p);
      }
      if (isNum(node.weightSrc)) {
        if (node.weightSrc < 0) errors.push(`The weight of "${node.label}" can't be negative.`);
        const p = { id: node.var + '.weight', kind: 'weight', label: `${node.label} · weight`, default: node.weightSrc, node, shared: false, level: node.key ? 'key' : 'detail' };
        model.params.push(p); model.paramById.set(p.id, p);
      }
    } else if (node.probSrc != null || node.weightSrc != null) {
      if (node.parent) warnings.push(`"${node.label}" has a prob or weight, but its parent is a decision, which picks the best option instead. It is ignored.`);
    }
    if (node.type === 'chance') {
      const kids = node.children;
      const usesW = kids.some((c) => c.weightSrc != null), usesP = kids.some((c) => c.probSrc != null);
      if (usesW && usesP) errors.push(`The children of "${node.label}" mix prob and weight; use one for all of them.`);
      if (kids.filter((c) => c.probSrc === 'remainder').length > 1) errors.push(`Only one child of "${node.label}" can use prob: remainder.`);
    }
    if (node.type === 'decision' && node.valueSrc != null) warnings.push(`"${node.label}" is a decision; its value is its best child, so its own value is ignored.`);
  });

  // Formulas: syntax and names
  const known = new Set([...model.paramById.keys(), ...model.byVar.keys()]);
  model.nodes.forEach((n) => { known.add(n.var + '.prob'); known.add(n.var + '.weight'); });
  const checkFormula = (src, where, allowExpected) => {
    if (typeof src !== 'string' || src === 'remainder') return;
    try {
      const c = compile(src);
      c.names.forEach((name) => {
        if (name === 'expected') { if (!allowExpected) errors.push(`"expected" can only be used in the value of a chance node (${where}).`); return; }
        if (!known.has(name)) errors.push(`Unknown name "${name}" in ${where}.`);
      });
    } catch (e) {
      errors.push((e instanceof FormulaError ? e.message : 'Bad formula') + ` (${where})`);
    }
  };
  model.nodes.forEach((n) => {
    checkFormula(n.valueSrc, `value of "${n.label}"`, n.type === 'chance');
    checkFormula(n.probSrc, `prob of "${n.label}"`, false);
    checkFormula(n.weightSrc, `weight of "${n.label}"`, false);
  });

  model.defaults = new Map(model.params.map((p) => [p.id, p.default]));
  return { model: errors.length ? null : model, draft: model, errors, warnings };
}
