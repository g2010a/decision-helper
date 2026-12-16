// Safe formula language for model values and probabilities.
// No eval: formulas are tokenized, parsed into a small tree and interpreted.
//
// Supported: numbers, names (snake_case, optionally "node.prob" / "node.weight"),
// + - * /, parentheses, comparisons (< <= > >= == !=), and/or/not,
// functions: min, max, avg, round, abs, if.

const FUNCTIONS = {
  min: { min: 1, fn: (...a) => Math.min(...a) },
  max: { min: 1, fn: (...a) => Math.max(...a) },
  avg: { min: 1, fn: (...a) => a.reduce((s, x) => s + x, 0) / a.length },
  abs: { min: 1, max: 1, fn: (x) => Math.abs(x) },
  round: { min: 1, max: 2, fn: (x, d = 0) => { const f = 10 ** d; return Math.round(x * f) / f; } },
  if: { min: 3, max: 3, fn: null } // handled lazily in evaluate
};

export const FUNCTION_NAMES = Object.keys(FUNCTIONS);

export class FormulaError extends Error {}

function tokenize(src) {
  const tokens = [];
  const s = String(src).replace(/−/g, '-').replace(/×/g, '*');
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
      if (!m) throw new FormulaError(`Unexpected "${c}" in "${src}"`);
      tokens.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?/.exec(s.slice(i));
      const w = m[0];
      if (w === 'and' || w === 'or' || w === 'not') tokens.push({ t: 'op', v: w });
      else if (w === 'true' || w === 'false') tokens.push({ t: 'num', v: w === 'true' ? 1 : 0 });
      else tokens.push({ t: 'name', v: w });
      i += w.length;
      continue;
    }
    const two = s.slice(i, i + 2);
    if (['<=', '>=', '==', '!='].includes(two)) { tokens.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/<>(),'.includes(c)) { tokens.push({ t: 'op', v: c }); i++; continue; }
    throw new FormulaError(`Unexpected "${c}" in "${src}"`);
  }
  return tokens;
}

function parse(src) {
  const tokens = tokenize(src);
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (v) => peek() && peek().t === 'op' && peek().v === v;
  const expect = (v) => {
    if (!isOp(v)) throw new FormulaError(`Expected "${v}" in "${src}"`);
    pos++;
  };
  const binary = (next, ops) => () => {
    let left = next();
    while (peek() && peek().t === 'op' && ops.includes(peek().v)) {
      const op = tokens[pos++].v;
      left = { k: 'bin', op, a: left, b: next() };
    }
    return left;
  };
  const primary = () => {
    const tk = tokens[pos++];
    if (!tk) throw new FormulaError(`Formula "${src}" ends too early`);
    if (tk.t === 'num') return { k: 'num', v: tk.v };
    if (tk.t === 'name') {
      if (isOp('(')) {
        pos++;
        const name = tk.v;
        if (!FUNCTIONS[name]) throw new FormulaError(`Unknown function "${name}" in "${src}"`);
        const args = [];
        if (!isOp(')')) {
          args.push(orExpr());
          while (isOp(',')) { pos++; args.push(orExpr()); }
        }
        expect(')');
        const f = FUNCTIONS[name];
        if (args.length < f.min || (f.max && args.length > f.max)) {
          throw new FormulaError(`Wrong number of arguments to ${name}() in "${src}"`);
        }
        return { k: 'call', name, args };
      }
      return { k: 'name', v: tk.v };
    }
    if (tk.t === 'op' && tk.v === '(') { const e = orExpr(); expect(')'); return e; }
    if (tk.t === 'op' && (tk.v === '-' || tk.v === '+')) return { k: 'neg', sign: tk.v, a: primary() };
    if (tk.t === 'op' && tk.v === 'not') return { k: 'not', a: cmp() };
    throw new FormulaError(`Unexpected "${tk.v}" in "${src}"`);
  };
  const mul = binary(primary, ['*', '/']);
  const add = binary(mul, ['+', '-']);
  const cmp = binary(add, ['<', '<=', '>', '>=', '==', '!=']);
  const andExpr = binary(cmp, ['and']);
  const orExpr = binary(andExpr, ['or']);
  const ast = orExpr();
  if (pos < tokens.length) throw new FormulaError(`Unexpected "${tokens[pos].v}" in "${src}"`);
  return ast;
}

function collectNames(ast, out) {
  if (ast.k === 'name') out.add(ast.v);
  else if (ast.k === 'bin') { collectNames(ast.a, out); collectNames(ast.b, out); }
  else if (ast.k === 'neg' || ast.k === 'not') collectNames(ast.a, out);
  else if (ast.k === 'call') ast.args.forEach((a) => collectNames(a, out));
  return out;
}

function run(ast, lookup) {
  switch (ast.k) {
    case 'num': return ast.v;
    case 'name': return lookup(ast.v);
    case 'neg': { const v = run(ast.a, lookup); return ast.sign === '-' ? -v : v; }
    case 'not': return run(ast.a, lookup) ? 0 : 1;
    case 'call': {
      if (ast.name === 'if') return run(ast.args[0], lookup) ? run(ast.args[1], lookup) : run(ast.args[2], lookup);
      return FUNCTIONS[ast.name].fn(...ast.args.map((a) => run(a, lookup)));
    }
    case 'bin': {
      if (ast.op === 'and') return run(ast.a, lookup) && run(ast.b, lookup) ? 1 : 0;
      if (ast.op === 'or') return run(ast.a, lookup) || run(ast.b, lookup) ? 1 : 0;
      const a = run(ast.a, lookup), b = run(ast.b, lookup);
      switch (ast.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return a / b;
        case '<': return a < b ? 1 : 0;
        case '<=': return a <= b ? 1 : 0;
        case '>': return a > b ? 1 : 0;
        case '>=': return a >= b ? 1 : 0;
        case '==': return a === b ? 1 : 0;
        case '!=': return a !== b ? 1 : 0;
      }
    }
  }
  throw new FormulaError('Bad formula');
}

const PREC = { or: 1, and: 2, '<': 3, '<=': 3, '>': 3, '>=': 3, '==': 3, '!=': 3, '+': 4, '-': 4, '*': 5, '/': 5 };
const SHOW = { '*': '×', '-': '−' };

// Rewrite the formula with every name replaced by its value, for "show the math" lines.
function explainAst(ast, lookup, fmt, parentPrec = 0) {
  switch (ast.k) {
    case 'num': return fmt(ast.v);
    case 'name': return fmt(lookup(ast.v));
    case 'neg': return (ast.sign === '-' ? '−' : '') + explainAst(ast.a, lookup, fmt, 6);
    case 'not': return 'not ' + explainAst(ast.a, lookup, fmt, 6);
    case 'call': return ast.name + '(' + ast.args.map((a) => explainAst(a, lookup, fmt)).join(', ') + ')';
    case 'bin': {
      const p = PREC[ast.op];
      const s = explainAst(ast.a, lookup, fmt, p) + ' ' + (SHOW[ast.op] || ast.op) + ' ' + explainAst(ast.b, lookup, fmt, p + 1);
      return p < parentPrec ? '(' + s + ')' : s;
    }
  }
  return '';
}

const cache = new Map();

export function compile(src) {
  const key = String(src);
  if (cache.has(key)) return cache.get(key);
  const ast = parse(key);
  const compiled = {
    src: key,
    names: collectNames(ast, new Set()),
    evaluate: (lookup) => run(ast, lookup),
    explain: (lookup, fmt) => explainAst(ast, lookup, fmt)
  };
  cache.set(key, compiled);
  return compiled;
}
