// Stand-in for next/link in the preview harness: a plain anchor that records
// the press instead of navigating.
import { forwardRef, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { previewState } from '../state';

type Href = string | { pathname?: string; query?: Record<string, string> };
type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: Href;
  children?: ReactNode;
  prefetch?: boolean | null;
  replace?: boolean;
  scroll?: boolean;
  shallow?: boolean;
  passHref?: boolean;
  legacyBehavior?: boolean;
};

function hrefText(href: Href): string {
  if (typeof href === 'string') return href;
  const query = href.query ? `?${new URLSearchParams(href.query).toString()}` : '';
  return `${href.pathname ?? ''}${query}`;
}

const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { href, prefetch: _prefetch, replace: _replace, scroll: _scroll, shallow: _shallow, passHref: _passHref, legacyBehavior: _legacy, onClick, ...rest },
  ref,
) {
  const text = hrefText(href);
  return (
    <a
      ref={ref}
      href={text}
      onClick={(event) => {
        onClick?.(event);
        event.preventDefault();
        previewState.navigations.push(`link ${text}`);
      }}
      {...rest}
    />
  );
});

export default Link;
