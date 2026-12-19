'use client';

// Listing/store photo with a graceful fallback. photo_url is free text set by a
// family member, so it may be dead, blocked, or mixed-content — on error we swap
// to the caller's placeholder rather than showing a broken-image glyph.
// referrerPolicy keeps the app URL out of the Referer sent to arbitrary hosts.

import { useCallback, useEffect, useState } from 'react';

export function ListingImage({
  src, alt, className, fallback,
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
  fallback: React.ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  // Reset when the source changes (e.g. list re-renders with a new listing).
  useEffect(() => { setFailed(false); }, [src]);

  // On a server-rendered page the <img> is in the HTML before React is
  // listening, so a dead URL can fire its one `error` event with no handler
  // attached, and React does not replay it. When the element is handed over
  // already finished and with no pixels, start its load again: a dead URL then
  // reports the failure to onError below. Nothing is decided here — a picture
  // that loads the second time stays — and one that loaded, or is still on its
  // way (loading="lazy"), is not fetched twice. The callback is stable so a
  // re-render does not repeat the check.
  const reportLostError = useCallback((img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth === 0) {
      // Not a typo: assigning src, even to itself, restarts the load.
      img.src = img.src;
    }
  }, []);

  const usable = typeof src === 'string' && /^https:\/\//i.test(src.trim());
  if (!usable || failed) return <>{fallback}</>;

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={reportLostError}
      src={src!.trim()}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
