// Stand-in for next/navigation inside the preview harness only (aliased in
// shoot.mjs). The router records navigations instead of leaving the page.
import { previewState } from '../state';

const router = {
  push: (href: string) => { previewState.navigations.push(`push ${href}`); },
  replace: (href: string) => { previewState.navigations.push(`replace ${href}`); },
  prefetch: (_href: string) => {},
  back: () => { previewState.navigations.push('back'); },
  forward: () => { previewState.navigations.push('forward'); },
  refresh: () => { previewState.navigations.push('refresh'); },
};

export function useRouter() { return router; }
export function usePathname() { return previewState.pathname; }
export function useSearchParams() { return new URLSearchParams(previewState.search); }
export function useParams() { return {} as Record<string, string>; }
export function useSelectedLayoutSegment() { return null; }
export function useSelectedLayoutSegments() { return [] as string[]; }
export function redirect(href: string): never { throw new Error(`Preview harness: redirect(${href}) is not supported`); }
export function permanentRedirect(href: string): never { return redirect(href); }
export function notFound(): never { throw new Error('Preview harness: notFound() is not supported'); }
export const ReadonlyURLSearchParams = URLSearchParams;
