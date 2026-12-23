import { lazy, useState, type ComponentType } from "react";

const preloaders: Array<() => Promise<unknown>> = [];

/**
 * `React.lazy` plus `preload()`. Once the module is here the real component renders in the same
 * pass, so a preloaded view opens without its Suspense fallback. Needs a Suspense boundary.
 */
export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>) {
  let loaded: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  const preload = () =>
    (pending ??= load().then(
      (component) => (loaded = component),
      (error: unknown) => {
        // A failed preload must not decide the fate of the real opening later on.
        pending = undefined;
        throw error;
      },
    ));
  const Lazy = lazy(async () => ({ default: await preload() }));
  preloaders.push(preload);

  function LazyView(props: P) {
    // Fixed for the lifetime of the mount: swapping the type later would drop the view's state.
    const [View] = useState<ComponentType<P>>(() => loaded ?? Lazy);
    return <View {...props} />;
  }
  return Object.assign(LazyView, { preload });
}

/** Fetches every lazy view. A failure is ignored here; opening the view tries again. */
export function preloadLazyViews(): Promise<unknown> {
  return Promise.allSettled(preloaders.map((preload) => preload()));
}
