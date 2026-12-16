// Number formatting for values, chances and the "show the math" lines.

const CURRENCY = { USD: '$', EUR: '€', GBP: '£', JPY: '¥', CHF: 'CHF ', CAD: 'C$', AUD: 'A$', INR: '₹' };

const nf = (opts) => new Intl.NumberFormat(undefined, opts);
const big = nf({ maximumFractionDigits: 2 });
const whole = nf({ maximumFractionDigits: 0 });
const small = nf({ maximumSignificantDigits: 4 });

// Plain number with grouping: 17,838.5 -> "17,838.5"; 0.0024 -> "0.0024"
export function num(x, { round = false } = {}) {
  if (!Number.isFinite(x)) return '—';
  if (Math.abs(x) < 1e-12) x = 0; // no "−0"
  const a = Math.abs(x);
  if (a !== 0 && a < 1) return small.format(x).replace('-', '−');
  return (round ? whole : big).format(x).replace('-', '−');
}

// Value with its unit: $17,838.50, −920 EUR, 12 hours
export function money(x, unit, opts = {}) {
  if (!Number.isFinite(x)) return '—';
  if (Math.abs(x) < 1e-12) x = 0;
  const sym = CURRENCY[unit];
  let s = num(x, opts);
  if (sym) {
    if (!opts.round && !Number.isInteger(Math.round(x * 100) / 100) && Math.abs(x) >= 1) s = nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(x).replace('-', '−');
    return s.startsWith('−') ? '−' + sym + s.slice(1) : sym + s;
  }
  return unit ? s + ' ' + unit : s;
}

// Chance as a percentage, keeping tiny chances readable: 0.000004 -> "0.0004%"
export function pct(p) {
  if (!Number.isFinite(p)) return '—';
  const v = p * 100;
  const a = Math.abs(v);
  if (a === 0) return '0%';
  if (a < 1) return nf({ maximumSignificantDigits: 4 }).format(v).replace('-', '−') + '%';
  // keep 99.99996% from showing as 100%
  if (a > 99 && a < 100) return nf({ maximumSignificantDigits: 8 }).format(v) + '%';
  return nf({ maximumFractionDigits: 2 }).format(v).replace('-', '−') + '%';
}

// A probability as a decimal for the math lines: 0.813008, 0.0000004, 0.999995
export function prob(p) {
  if (!Number.isFinite(p)) return '—';
  return nf({ maximumSignificantDigits: 6 }).format(Math.abs(p) < 1e-15 ? 0 : p).replace('-', '−');
}

// Number for an input box (no grouping, so it stays editable)
export function editable(x) {
  if (!Number.isFinite(x)) return '';
  return String(Number(x.toPrecision(12)));
}
