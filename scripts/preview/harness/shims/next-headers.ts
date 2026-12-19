// Stand-in for next/headers inside the preview harness only (aliased in
// shoot.mjs). There is no request here, so both accessors throw, exactly as
// they do outside a request scope in Next: server helpers that guard them
// (lib/i18n/server.ts) fall back to the default locale.
function outsideRequest(): never {
  throw new Error('Preview harness: no request scope (next/headers)');
}

export function cookies(): never { return outsideRequest(); }
export function headers(): never { return outsideRequest(); }
export function draftMode(): never { return outsideRequest(); }
