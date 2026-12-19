// The NEXT_PUBLIC_* values the bundled app code reads at runtime, through a
// `process.env` object on window. These are preview placeholders, not real
// keys: Supabase points at /__supabase on the page's own origin, where a
// screen's `api` fixtures (keys like "/__supabase/rest/v1/events") answer.
export function baseEnv(origin: string): Record<string, string> {
  return {
    NODE_ENV: 'production',
    NEXT_PUBLIC_SUPABASE_URL: `${origin}/__supabase`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'preview-placeholder-not-a-key',
    NEXT_PUBLIC_SITE_URL: origin,
    NEXT_PUBLIC_APP_URL: origin,
  };
}

export function installEnv(extra: Record<string, string> = {}) {
  const w = window as unknown as { process?: { env: Record<string, string> } };
  w.process = { env: { ...baseEnv(window.location.origin), ...extra } };
}
