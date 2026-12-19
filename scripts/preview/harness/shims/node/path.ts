// Stand-in for node:path in the preview bundle: POSIX joins, enough for module-
// level constants in server helpers that the bundle pulls in.
function normalize(input: string): string {
  const absolute = input.startsWith('/');
  const parts: string[] = [];
  for (const part of input.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (parts.length && parts[parts.length - 1] !== '..') parts.pop(); else if (!absolute) parts.push('..'); continue; }
    parts.push(part);
  }
  return (absolute ? '/' : '') + parts.join('/') || (absolute ? '/' : '.');
}

export const sep = '/';
export function join(...parts: string[]): string { return normalize(parts.filter(Boolean).join('/')); }
export function resolve(...parts: string[]): string {
  let out = '';
  for (const part of parts) out = part.startsWith('/') ? part : `${out}/${part}`;
  return normalize(out.startsWith('/') ? out : `/${out}`);
}
export function isAbsolute(p: string): boolean { return p.startsWith('/'); }
export function basename(p: string, ext?: string): string {
  const base = p.split('/').filter(Boolean).pop() ?? '';
  return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base;
}
export function dirname(p: string): string { return normalize(p.split('/').slice(0, -1).join('/') || (p.startsWith('/') ? '/' : '.')); }
export function extname(p: string): string { const b = basename(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; }
export function relative(from: string, to: string): string {
  const a = resolve(from).split('/').filter(Boolean);
  const b = resolve(to).split('/').filter(Boolean);
  while (a.length && b.length && a[0] === b[0]) { a.shift(); b.shift(); }
  return [...a.map(() => '..'), ...b].join('/');
}

const path = { sep, join, resolve, isAbsolute, basename, dirname, extname, relative, normalize, posix: {} as Record<string, unknown> };
path.posix = path;
export { normalize };
export default path;
