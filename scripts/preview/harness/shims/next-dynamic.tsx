// Stand-in for next/dynamic in the preview harness: React.lazy with the same
// loading fallback. `ssr` has no meaning here.
import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';

type Loader<P> = () => Promise<ComponentType<P> | { default: ComponentType<P> }>;
type Options = { ssr?: boolean; loading?: () => ReactNode };

export default function dynamic<P extends object>(loader: Loader<P>, options: Options = {}) {
  const Lazy = lazy(async () => {
    const loaded = await loader();
    return { default: 'default' in loaded ? loaded.default : loaded };
  });
  const Loading = options.loading;
  return function DynamicComponent(props: P) {
    return (
      <Suspense fallback={Loading ? <Loading /> : null}>
        <Lazy {...props} />
      </Suspense>
    );
  };
}
