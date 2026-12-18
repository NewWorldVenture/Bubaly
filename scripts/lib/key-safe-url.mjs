// A Supabase API URL a service key may be sent to: https anywhere, plain http
// only to this machine (the isolated CI stack), and never with credentials
// embedded in the URL. Anything else would put the key on the wire in
// cleartext. audit-supabase-schema.mjs applies the same rule inline.
export function isKeySafeUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) return false;
  if (parsed.protocol === 'https:') return true;
  return parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
}
