// Decision Helper: user interface.
// Plain JavaScript modules, no framework and no build step.

import { parseModel } from './engine/model.js';
import { evaluate, findFlips } from './engine/evaluate.js';
import { buildLink, readLink } from './engine/share.js';
import { num, money, pct, prob, editable } from './ui/format.js';

const $ = (sel) => document.querySelector(sel);

// Tiny element builder: h('div', { class: 'x', onclick: fn }, child, ...)
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const ICON = {
  decision: '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="1" y="1" width="12" height="12" fill="#2F5BD3"/></svg>',
  chance: '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="6" fill="#B26A00"/></svg>',
  outcome: '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1 L13 13 L1 13 Z" fill="#5B6270"/></svg>'
};
const icon = (type) => h('span', { html: ICON[type], 'aria-hidden': 'true', style: 'display:flex' });

const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be unavailable */ } }
};

const state = {
  builtins: [],
  model: null,
  text: '',
  source: null,
  values: new Map(),
  result: null,
  flips: [],
  updaters: [],
  view: 'run'
};

// ---------- helpers ----------

const isCost = () => state.model.objective === 'min';
const unitOf = (p) => (p && p.unit) || state.model.unit;
const valueOf = (id) => (state.values.has(id) ? state.values.get(id) : state.model.defaults.get(id));
const changedEntries = () => [...state.values].filter(([id, v]) => Math.abs(v - state.model.defaults.get(id)) > 1e-12);
const roundIfLarge = (x) => ({ round: Math.abs(x) >= 100 });

function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2200);
}

function banner(text) {
  const b = $('#banner');
  b.textContent = text || '';
  b.hidden = !text;
}

async function copyText(text, done = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', { style: 'position:fixed;opacity:0' });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast(done);
}

function download(name, text) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/yaml' })), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// Reads what people type: "1,400", "239,88", "70", "-6000", "1e6"
function parseNumber(raw) {
  let s = String(raw).trim().replace(/\s/g, '').replace(/−/g, '-').replace(/[$€£%]/g, '');
  if (s === '') return NaN;
  if (s.includes('.') && s.includes(',')) s = s.replace(/,/g, '');
  else if (/^-?\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '');
  else s = s.replace(',', '.');
  return /^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/i.test(s) ? Number(s) : NaN;
}

function ancestorsText(node) {
  const names = [];
  for (let n = node.parent; n && n.parent; n = n.parent) names.unshift(n.label);
  return names.join(' › ');
}

// How an input is named in "What could change the decision"
function describeParam(p) {
  if (p.shared) return { what: p.label, where: '' };
  const kind = p.kind === 'prob' ? 'Chance' : p.kind === 'weight' ? 'Weight' : isCost() ? 'Cost' : 'Value';
  return { what: `${kind} of ${p.node.label}`, where: ancestorsText(p.node) };
}

function formatParam(p, x) {
  if (p.kind === 'prob') return pct(x);
  if (p.kind === 'weight') return num(x);
  return money(x, unitOf(p), roundIfLarge(x));
}

// ---------- loading ----------

async function fetchText(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.text();
}

async function loadSource(source, values = new Map(), { keepAddress = false } = {}) {
  let text;
  try {
    if (source.kind === 'builtin') {
      const b = state.builtins.find((x) => x.id === source.id);
      if (!b) throw new Error(`There is no built-in model called "${source.id}".`);
      text = await fetchText('models/' + b.file);
    } else if (source.kind === 'url') {
      text = await fetchText(source.url);
    } else {
      text = source.yaml;
    }
  } catch (e) {
    banner(`Couldn't load the model: ${e.message}${source.kind === 'url' ? ' The site may not allow other sites to read the file.' : ''}`);
    return false;
  }
  return openText(text, source, values, { keepAddress });
}

function openText(text, source, values = new Map(), { keepAddress = false } = {}) {
  const parsed = parseModel(text);
  if (!parsed.model) {
    banner('This model has problems; fix them in the editor.');
    state.text = text;
    showView('edit');
    $('#yaml-text').value = text;
    runChecks();
    return false;
  }
  banner('');
  state.model = parsed.model;
  state.text = text;
  state.source = source;
  state.warnings = parsed.warnings;
  state.values = new Map();
  for (const [id, v] of values) if (state.model.paramById.has(id)) state.values.set(id, v);

  $('#model-title').textContent = state.model.title;
  $('#model-badge').textContent = source.kind === 'builtin' ? 'Built-in' : source.kind === 'url' ? 'From a link' : 'Your model';
  $('#yaml-name').textContent = state.model.id + '.yaml';
  document.title = state.model.title + ' · Decision Helper';

  store.set('dh.last', source.kind === 'inline' && text.length > 200000 ? null : source);
  rememberRecent(source, state.model.title);
  if (!keepAddress) buildLink(location.href, source, null).then((u) => history.replaceState(null, '', u)).catch(() => {});

  renderInputs();
  recompute();
  showView('run');
  return true;
}

function rememberRecent(source, title) {
  if (source.kind === 'inline' && source.yaml.length > 100000) return;
  const key = JSON.stringify(source.kind === 'builtin' ? source.id : source.kind === 'url' ? source.url : source.yaml);
  const list = store.get('dh.recent', []).filter((r) => r.key !== key);
  list.unshift({ key, title, source });
  store.set('dh.recent', list.slice(0, 6));
}

// ---------- calculation ----------

let pending = 0;
function schedule() {
  if (pending) return;
  pending = requestAnimationFrame(() => { pending = 0; recompute(); });
}

function recompute() {
  const m = state.model;
  state.result = evaluate(m, state.values);
  state.flips = state.result.fatal ? [] : findFlips(m, state.values, 3);
  renderResult();
  renderFlips();
  renderBreakdown();
  state.updaters.forEach((fn) => fn(state.result));
  const n = changedEntries().length;
  $('#changed-count').textContent = n ? `${n} changed from defaults` : 'All at defaults';
}

// ---------- result ----------

function renderResult() {
  const el = $('#result');
  const m = state.model, r = state.result;
  el.replaceChildren();
  el.classList.toggle('problem', !!r.fatal);
  if (r.fatal) {
    el.append(h('div', { class: 'result-main' },
      h('div', { class: 'eyebrow', style: 'color:var(--bad)', text: 'Cannot calculate' }),
      h('p', { text: r.fatal })));
    return;
  }
  const best = r.best, next = r.next;
  const word = isCost() ? 'expected cost' : 'expected value';
  const main = h('div', { class: 'result-main' },
    h('div', { class: 'eyebrow', text: isCost() ? 'Recommended · lowest expected cost' : 'Recommended · highest expected value' }),
    h('div', { class: 'best-label', text: best.node.label }),
    h('div', { class: 'best-value' }, money(best.value, m.unit, roundIfLarge(best.value)), ' ', h('span', { text: word })));
  if (next) {
    const diff = Math.abs(best.value - next.value);
    const p = h('p', null,
      h('b', { text: `${money(diff, m.unit, roundIfLarge(diff))} ${isCost() ? 'below' : 'above'} value of '${next.node.label}'` }),
      ` (${money(next.value, m.unit, roundIfLarge(next.value))}), the next best option.`);
    main.append(p);
    const rel = relativeText(best.value, next.value, next.node.label);
    if (rel) main.append(h('p', { class: 'muted', text: rel }));
  }
  const problems = r.issues.map((i) => i.text);
  if (problems.length) main.append(h('ul', { class: 'issues' }, problems.map((t) => h('li', { text: t }))));
  el.append(main);

  if (r.ranked.length > 1) {
    const max = Math.max(...r.ranked.map((o) => Math.abs(o.value))) || 1;
    el.append(h('div', { class: 'ranking' },
      h('h3', { text: `All options, ${word}` }),
      r.ranked.map((o, i) => h('div', { class: 'rank-row' + (i === 0 ? ' best' : '') },
        h('div', { class: 'split' }, h('span', { style: i === 0 ? 'font-weight:700' : '', text: o.node.label }), h('b', { text: money(o.value, m.unit, roundIfLarge(o.value)) })),
        h('div', { class: 'bar' }, h('div', { style: `width:${Math.max(1.5, Math.abs(o.value) / max * 100)}%` }))))));
  }
}

// A percentage that stays meaningful: measured against the worse option, only when both share a sign
function relativeText(best, next, nextLabel) {
  if (!next || Math.sign(best) !== Math.sign(next) || best === 0) return '';
  const share = Math.abs(best - next) / Math.abs(next);
  const p2 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(share * 100) + '%';
  if (isCost() && next > 0) return `${p2} less than '${nextLabel}'.`;
  if (!isCost() && next < 0) return `Avoids ${p2} of the expected harm of '${nextLabel}'.`;
  if (!isCost() && next > 0) return `${p2} more than '${nextLabel}'.`;
  return '';
}

// ---------- inputs ----------

function makeField(p, label) {
  const unit = unitOf(p);
  const currency = p.kind === 'value' && /^(USD|EUR|GBP|JPY|CAD|AUD|INR)$/.test(unit);
  const prefix = currency ? money(0, unit).replace(/0.*$/, '') : '';
  const suffix = p.kind === 'prob' ? '%' : p.kind === 'weight' ? 'wt' : (!currency && unit ? unit : '');
  const shown = () => (p.kind === 'prob' ? editable(valueOf(p.id) * 100) : editable(valueOf(p.id)));
  const input = h('input', { type: 'text', inputmode: 'decimal', id: 'in-' + p.id, 'aria-label': label, autocomplete: 'off', value: shown() });
  const box = h('div', { class: 'field' }, prefix && h('span', { class: 'affix', text: prefix }), input, suffix && h('span', { class: 'affix', text: suffix }));
  input.addEventListener('input', () => {
    const n = parseNumber(input.value);
    const ok = Number.isFinite(n) && (p.kind !== 'prob' || (n >= 0 && n <= 100)) && (p.kind !== 'weight' || n >= 0);
    box.classList.toggle('bad', !ok);
    if (!ok) return;
    state.values.set(p.id, p.kind === 'prob' ? n / 100 : n);
    schedule();
  });
  input.addEventListener('blur', () => { if (!box.classList.contains('bad')) input.value = shown(); });
  box.refresh = () => { input.value = shown(); box.classList.remove('bad'); };
  return box;
}

function changedDot(p) {
  const dot = h('span', { class: 'dot', title: 'Changed from default', hidden: true });
  state.updaters.push(() => { dot.hidden = Math.abs(valueOf(p.id) - p.default) <= 1e-12; });
  return dot;
}

function sharedRow(p) {
  return h('div', { class: 'field-row' },
    h('label', { class: 'name', for: 'in-' + p.id },
      h('span', { class: 'label' }, p.label, changedDot(p)),
      h('code', { text: p.id })),
    makeField(p, p.label));
}

function calcBox(get, note, badIf) {
  const box = h('div', { class: 'calc' });
  state.updaters.push((r) => {
    const v = get(r);
    box.replaceChildren(v, note ? h('small', { text: note }) : '');
    box.classList.toggle('bad', !!(badIf && badIf(r)));
  });
  return box;
}

function nodeRow(node, baseDepth) {
  const m = state.model;
  const pv = m.paramById.get(node.var);
  const pp = m.paramById.get(node.var + '.prob');
  const pw = m.paramById.get(node.var + '.weight');
  const indent = Math.max(0, node.depth - baseDepth) * 14;
  const code = h('code', { text: node.var });
  if (pw) state.updaters.push((r) => { code.textContent = `${node.var} · ${pct(r.probOf(node))}`; });

  let valueCell;
  if (pv) valueCell = makeField(pv, `${node.label} ${isCost() ? 'cost' : 'value'}`);
  else {
    const note = node.type === 'chance' ? 'expected' : node.type === 'decision' ? 'best' : 'calculated';
    valueCell = calcBox((r) => money(r.valueOf(node).value, m.unit), note);
  }

  let chanceCell = h('div');
  if (node.parent && node.parent.type === 'chance') {
    if (pp) chanceCell = makeField(pp, `${node.label} chance`);
    else if (pw) chanceCell = makeField(pw, `${node.label} weight`);
    else {
      const note = node.probSrc === 'remainder' ? 'remainder' : 'formula';
      chanceCell = calcBox((r) => pct(r.probOf(node)), note, (r) => r.probOf(node) < -1e-9);
    }
  }
  const dots = [pv, pp, pw].filter(Boolean).map(changedDot);
  return h('div', { class: 'node-row' },
    h('div', { class: 'name', style: `padding-left:${indent}px` },
      h('span', { class: 'label', style: node.children.length ? 'font-weight:700' : '' }, node.label, dots),
      code),
    valueCell, chanceCell);
}

function sharedBlock(params) {
  const key = params.filter((p) => p.level !== 'detail');
  const detail = params.filter((p) => p.level === 'detail');
  const out = key.map(sharedRow);
  if (detail.length) {
    out.push(h('details', { class: 'more' },
      h('summary', { text: `More inputs (${detail.length})` }),
      h('div', null, detail.map(sharedRow))));
  }
  return out;
}

function renderInputs() {
  const m = state.model;
  state.updaters = [];
  const box = $('#inputs');
  box.replaceChildren(
    h('div', { class: 'split' }, h('h2', { text: 'Your inputs' }), h('span', { id: 'changed-count', class: 'small muted' })),
    h('div', { id: 'flips', class: 'flips' }));

  const shared = m.params.filter((p) => p.shared);
  const used = new Set();
  const optionLabels = new Set(m.options.map((o) => o.label));

  for (const opt of m.options) {
    const group = h('section', { class: 'group' });
    const total = h('span', { class: 'total' });
    state.updaters.push((r) => { const v = r.valueOf(opt).value; total.textContent = money(v, m.unit, roundIfLarge(v)); });
    group.append(h('div', { class: 'group-head' }, h('span', { text: opt.label }), total));

    const mine = shared.filter((p) => p.group === opt.label);
    mine.forEach((p) => used.add(p.id));
    group.append(...sharedBlock(mine));

    const nodes = [];
    const walk = (n) => { nodes.push(n); n.children.forEach(walk); };
    if (opt.children.length) opt.children.forEach(walk);
    else if (m.paramById.has(opt.var) || !mine.length) nodes.push(opt);
    if (nodes.length) {
      const hasChance = nodes.some((n) => n.parent && n.parent.type === 'chance');
      group.append(h('div', { class: 'node-row node-head' },
        h('span', { text: 'Outcome' }), h('span', { text: isCost() ? 'Cost' : 'Value' }), h('span', { text: hasChance ? 'Chance' : '' })));
      nodes.forEach((n) => group.append(nodeRow(n, opt.children.length ? opt.depth + 1 : opt.depth)));
    }
    box.append(group);
  }

  // Shared inputs that belong to no single option
  const rest = shared.filter((p) => !used.has(p.id));
  const groups = new Map();
  rest.forEach((p) => {
    const g = p.group && !optionLabels.has(p.group) ? p.group : 'Shared inputs';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(p);
  });
  for (const [name, list] of groups) {
    box.append(h('section', { class: 'group' }, h('div', { class: 'group-head' }, h('span', { text: name })), sharedBlock(list)));
  }
}

function renderFlips() {
  const box = $('#flips');
  if (!box) return;
  box.replaceChildren(h('h3', { text: 'What could change the decision' }));
  if (!state.flips.length) {
    box.append(h('p', { class: 'flip', text: 'No single input, changed on its own within its range, would change the decision.' }));
    return;
  }
  for (const f of state.flips) {
    const d = describeParam(f.param);
    box.append(h('div', { class: 'flip' },
      h('b', { text: 'If: ' }), d.what, d.where ? h('span', { class: 'path', text: ` (${d.where})` }) : '', ` ${f.dir} ${formatParam(f.param, f.at)}`,
      h('br'),
      h('b', { text: 'Then: ' }), f.winner.label));
  }
}

// ---------- breakdown ----------

function mathLine(node, r) {
  const m = state.model;
  const v = r.valueOf(node);
  const names = (src, expected) => (name) => {
    if (name === 'expected') return expected;
    const dot = name.indexOf('.');
    if (dot > 0) { const n = m.byVar.get(name.slice(0, dot)); return name.endsWith('.prob') ? r.probOf(n) : NaN; }
    const p = m.paramById.get(name);
    if (p && p.shared) return valueOf(name);
    return r.valueOf(m.byVar.get(name)).value;
  };
  const formula = (src, expected) => {
    if (typeof src !== 'string') return '';
    try {
      const { compile } = state.compileMod;
      const c = compile(src);
      const shown = c.explain(names(src, expected), (x) => num(x));
      return /^[A-Za-z_][\w.]*$/.test(src.trim()) ? `${src} = ${shown}` : `${src} = ${shown} = ${num(v.value)}`;
    } catch { return src; }
  };
  if (node.type === 'decision') {
    return `${isCost() ? 'lowest' : 'highest'} of ${node.children.map((c) => num(r.valueOf(c).value)).join(', ')}  →  ${v.best ? v.best.label : ''}`;
  }
  if (node.type === 'chance') {
    let s = v.terms.map((t) => `${prob(t.prob)} × ${num(t.value)}`).join(' + ') + ` = ${num(v.expected)}`;
    if (node.children.some((c) => c.weightSrc != null)) {
      const ws = node.children.map((c) => { const w = weightValue(c); return Number.isFinite(w) ? num(w) : c.weightSrc; });
      s = `weights ${ws.join(', ')} become chances; ` + s;
    }
    if (typeof node.valueSrc === 'string') s += `;  ${formula(node.valueSrc, v.expected)}`;
    return s;
  }
  return formula(node.valueSrc);
}

function weightValue(node) {
  const p = state.model.paramById.get(node.var + '.weight');
  return p ? valueOf(p.id) : NaN;
}

function renderBreakdown() {
  const m = state.model, r = state.result;
  const box = $('#breakdown');
  const valueWord = isCost() ? 'Cost' : 'Value';
  box.replaceChildren(
    h('div', { class: 'breakdown-head' },
      h('h2', { text: isCost() ? 'How the costs roll up' : 'How the values roll up' }),
      h('div', { class: 'legend' },
        h('span', null, icon('decision'), isCost() ? 'Decision: picks the lowest' : 'Decision: picks the highest'),
        h('span', null, icon('chance'), 'Chance: sum of chance × value'),
        h('span', null, icon('outcome'), 'Outcome'))));
  if (r.fatal) { box.append(h('p', { class: 'muted', text: r.fatal })); return; }
  const tbody = h('tbody');
  const bestVar = r.best && r.best.node.var, nextVar = r.next && r.next.node.var;
  const walk = (node) => {
    const v = r.valueOf(node).value;
    const underChance = node.parent && node.parent.type === 'chance';
    const p = underChance ? r.probOf(node) : null;
    let tag = '';
    if (node.var === bestVar && m.options.length > 1) tag = h('span', { class: 'tag best', text: 'Best' });
    else if (node.var === nextVar) {
      const d = Math.abs(r.next.value - r.best.value);
      tag = h('span', { class: 'tag', text: `Next best, ${money(d, m.unit, roundIfLarge(d))} ${isCost() ? 'more' : 'lower'}` });
    }
    const pad = node.depth * 22;
    tbody.append(h('tr', { class: 'node' + (node.var === bestVar ? ' best-row' : '') },
      h('td', null, h('div', { class: 'node-name', style: `padding-left:${pad}px` }, icon(node.type),
        h('span', { style: node.depth <= 1 || node.children.length ? 'font-weight:700' : '', text: node.label }), tag)),
      h('td', { text: p == null ? '' : pct(p) }),
      h('td', null, h('b', { text: money(v, m.unit) })),
      h('td', { class: 'col-contrib', text: p == null ? '' : money(p * v, m.unit) })));
    const line = mathLine(node, r);
    if (line) tbody.append(h('tr', { class: 'math' + (node.var === bestVar ? ' best-row' : '') }, h('td', { colspan: 4 }, h('code', { style: `display:block;padding-left:${pad + 22}px`, text: line }))));
    node.children.forEach(walk);
  };
  walk(m.root);
  box.append(h('div', { class: 'table-wrap' }, h('table', { class: 'rollup' },
    h('thead', null, h('tr', null,
      h('th', { text: 'Node' }), h('th', { class: 'col-chance', text: 'Chance' }), h('th', { class: 'col-value', text: valueWord }), h('th', { class: 'col-contrib', text: `Chance × ${valueWord.toLowerCase()}` }))),
    tbody)));
}

// ---------- editor ----------

let checkTimer = 0;
function runChecks() {
  const text = $('#yaml-text').value;
  const parsed = parseModel(text);
  const list = $('#check-list');
  list.replaceChildren();
  const item = (cls, mark, content) => list.append(h('li', { class: cls }, h('b', { text: mark }), h('span', null, content)));
  parsed.errors.forEach((e) => item('err', '✗', e));
  parsed.warnings.forEach((w) => item('warn', '!', w));
  if (parsed.model) {
    const r = evaluate(parsed.model, new Map());
    if (r.fatal) item('err', '✗', r.fatal);
    r.issues.forEach((i) => item('warn', '!', i.text));
    const m = parsed.model;
    $('#check-title').textContent = r.fatal ? 'Model has problems' : 'Valid model';
    $('#check-summary').textContent = `${m.options.length} options · ${m.nodes.length} nodes · ${m.params.length} editable values`;
    if (!r.fatal && r.best) {
      const cost = m.objective === 'min';
      const d = r.next ? Math.abs(r.best.value - r.next.value) : 0;
      item('ok', '✓', `Preview at defaults: ${r.best.node.label}, ${money(r.best.value, m.unit, roundIfLarge(r.best.value))}` +
        (r.next ? `, ${money(d, m.unit, roundIfLarge(d))} ${cost ? 'below' : 'above'} value of '${r.next.node.label}'` : ''));
    }
  } else {
    $('#check-title').textContent = 'Model has problems';
    $('#check-summary').textContent = `${parsed.errors.length} to fix before it can run`;
  }
  return parsed;
}

function applyEditor() {
  const text = $('#yaml-text').value;
  const parsed = runChecks();
  if (!parsed.model) { toast('Fix the problems listed first'); return; }
  const same = text === state.text && state.source;
  const values = same ? state.values : new Map();
  openText(text, same ? state.source : { kind: 'inline', yaml: text }, values);
}

// ---------- views, dialogs ----------

function showView(view) {
  state.view = view;
  $('#run-view').hidden = view !== 'run';
  $('#edit-view').hidden = view !== 'edit';
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  if (view === 'edit') {
    const ta = $('#yaml-text');
    if (!ta.dataset.dirty) ta.value = state.text;
    runChecks();
  }
}

function setTab(tab) {
  $('#run-view').dataset.tab = tab;
  document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
}

function renderOpenDialog() {
  const list = $('#builtin-list');
  list.replaceChildren(...state.builtins.map((b) => h('button', {
    type: 'button',
    class: 'builtin' + (state.source && state.source.kind === 'builtin' && state.source.id === b.id ? ' current' : ''),
    onclick: () => { $('#open-dialog').close(); loadSource({ kind: 'builtin', id: b.id }); }
  }, h('b', { text: b.title }), h('span', { text: b.summary }))));
  const recent = store.get('dh.recent', []).filter((r) => r.source && r.source.kind !== 'builtin');
  const rbox = $('#recent');
  rbox.replaceChildren();
  if (recent.length) {
    rbox.append(h('strong', { text: 'Recent on this device:' }),
      ...recent.map((r) => h('button', { type: 'button', onclick: () => { $('#open-dialog').close(); loadSource(r.source); }, text: r.title })));
  }
}

async function openShare() {
  const m = state.model;
  const changed = new Map(changedEntries());
  const plain = await buildLink(location.href, state.source, null);
  const withValues = await buildLink(location.href, state.source, changed);
  $('#link-defaults').value = plain;
  $('#link-values').value = withValues;
  $('#changed-note').textContent = changed.size ? `${changed.size} changed from defaults` : 'All values at their defaults';
  let note = 'Your values sit after the #, so browsers don\'t send them to the web server.';
  if (state.source.kind === 'inline') {
    note += ` This model isn't built in, so both links carry the whole model, compressed (${plain.length.toLocaleString()} characters).`;
    if (plain.length > 8000) note += ' Some chat apps cut very long links; sending the .yaml file is safer.';
  }
  $('#share-note').textContent = note;
  $('#share-dialog').showModal();
  void m;
}

function explanation() {
  const m = state.model, r = state.result;
  const lines = [`Decision: ${m.title}`];
  if (r.fatal) { lines.push('Cannot calculate: ' + r.fatal); return lines.join('\n'); }
  const fm = (x) => money(x, m.unit, roundIfLarge(x));
  lines.push(`Recommended: ${r.best.node.label} (${isCost() ? 'expected cost' : 'expected value'} ${fm(r.best.value)})`);
  if (r.next) lines.push(`${fm(Math.abs(r.best.value - r.next.value))} ${isCost() ? 'below' : 'above'} value of '${r.next.node.label}' (${fm(r.next.value)}), the next best option.`);
  lines.push('', 'All options:');
  r.ranked.forEach((o) => lines.push(`- ${o.node.label}: ${fm(o.value)}`));
  if (state.flips.length) {
    lines.push('', 'What could change the decision:');
    state.flips.forEach((f) => {
      const d = describeParam(f.param);
      lines.push(`- If: ${d.what}${d.where ? ` (${d.where})` : ''} ${f.dir} ${formatParam(f.param, f.at)}. Then: ${f.winner.label}`);
    });
  }
  const changed = changedEntries();
  if (changed.length) {
    lines.push('', 'Values changed from the defaults:');
    changed.forEach(([id, v]) => { const p = m.paramById.get(id); lines.push(`- ${p.shared ? p.label : describeParam(p).what}: ${formatParam(p, v)}`); });
  }
  return lines.join('\n');
}

async function readFileInto(file) {
  const text = await file.text();
  $('#paste-input').value = text;
}

function wire() {
  $('#model-button').addEventListener('click', () => { renderOpenDialog(); $('#open-dialog').showModal(); });
  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('#reset-button').addEventListener('click', () => {
    state.values = new Map();
    renderInputs();
    recompute();
    toast('Inputs reset to defaults');
  });
  $('#share-button').addEventListener('click', openShare);
  document.querySelectorAll('dialog').forEach((d) => {
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => d.close()));
  });
  document.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copyText($('#' + b.dataset.copy).value, 'Link copied')));
  $('#share-download').addEventListener('click', () => download(state.model.id + '.yaml', state.text));
  $('#share-explain').addEventListener('click', () => copyText(explanation(), 'Explanation copied'));

  $('#url-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = $('#url-input').value.trim();
    if (!url) return;
    $('#open-dialog').close();
    loadSource({ kind: 'url', url });
  });
  $('#file-input').addEventListener('change', (e) => { if (e.target.files[0]) readFileInto(e.target.files[0]); });
  const drop = $('#drop-zone');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) readFileInto(e.dataTransfer.files[0]); });
  $('#paste-button').addEventListener('click', () => {
    const text = $('#paste-input').value;
    if (!text.trim()) { toast('Paste or choose a YAML file first'); return; }
    $('#open-dialog').close();
    openText(text, { kind: 'inline', yaml: text });
  });
  $('#ai-copy').addEventListener('click', async () => {
    try { await copyText(await fetchText('ai-prompt.txt'), 'AI prompt copied'); } catch { toast('Could not load the prompt'); }
  });

  const ta = $('#yaml-text');
  ta.addEventListener('input', () => { ta.dataset.dirty = '1'; clearTimeout(checkTimer); checkTimer = setTimeout(runChecks, 250); });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    }
  });
  $('#apply-button').addEventListener('click', () => { delete ta.dataset.dirty; applyEditor(); });
  $('#download-button').addEventListener('click', () => download(((state.model && state.model.id) || 'model') + '.yaml', ta.value));
  $('#revert-button').addEventListener('click', () => { ta.value = state.text; delete ta.dataset.dirty; runChecks(); });
}

async function init() {
  wire();
  setTab('inputs');
  state.compileMod = await import('./engine/expr.js');
  try { state.builtins = JSON.parse(await fetchText('models/index.json')); } catch { state.builtins = []; }
  let link = { source: null, values: new Map() };
  try { link = await readLink(location.href); } catch { banner('The link could not be read; opening the default model.'); }
  if (link.source) {
    const ok = await loadSource(link.source, link.values, { keepAddress: true });
    if (ok) return;
  }
  const last = store.get('dh.last', null);
  if (last && !link.source && (await loadSource(last))) return;
  if (state.builtins[0]) await loadSource({ kind: 'builtin', id: state.builtins[0].id });
}

init();
