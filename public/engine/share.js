// Share links.
//
//   Built-in model:   ?tree=<id>          values: #<input>=<number>&...
//   Model at a URL:   ?url=<address>      values: #<input>=<number>&...
//   Any other model:  #m=<compressed YAML>&<input>=<number>&...
//
// Everything after "#" stays in the browser; it is not sent to the web server.
// The YAML is compressed with the browser's built-in deflate and written as base64url.

function toBase64Url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

export async function compressText(text) {
  return toBase64Url(await pipe(new TextEncoder().encode(text), new CompressionStream('deflate-raw')));
}

export async function decompressText(code) {
  return new TextDecoder().decode(await pipe(fromBase64Url(code), new DecompressionStream('deflate-raw')));
}

// Shortest decimal text that round-trips the number.
function numText(x) {
  return String(Number(x.toPrecision(12)));
}

// source: { kind: 'builtin', id } | { kind: 'url', url } | { kind: 'inline', yaml }
// changed: Map of input id -> number (only inputs that differ from their defaults)
export async function buildLink(baseUrl, source, changed) {
  const u = new URL(baseUrl);
  u.search = '';
  u.hash = '';
  const hash = new URLSearchParams();
  if (source.kind === 'builtin') u.searchParams.set('tree', source.id);
  else if (source.kind === 'url') u.searchParams.set('url', source.url);
  else hash.set('m', await compressText(source.yaml));
  if (changed) for (const [k, v] of changed) hash.set(k, numText(v));
  const h = hash.toString();
  return u.toString() + (h ? '#' + h : '');
}

// Returns { source, values } from a page address. values is a Map of input id -> number.
export async function readLink(href) {
  const u = new URL(href);
  const hash = new URLSearchParams(u.hash.replace(/^#/, ''));
  let source = null;
  if (hash.has('m')) source = { kind: 'inline', yaml: await decompressText(hash.get('m')) };
  else if (u.searchParams.get('tree')) source = { kind: 'builtin', id: u.searchParams.get('tree') };
  else if (u.searchParams.get('url')) source = { kind: 'url', url: u.searchParams.get('url') };
  const values = new Map();
  for (const [k, v] of hash) {
    if (k === 'm') continue;
    const n = Number(v);
    if (v !== '' && Number.isFinite(n)) values.set(k, n);
  }
  return { source, values };
}
