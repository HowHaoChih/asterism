import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * Wraps a callback in a function with a permanently stable identity.
 *
 * Store actions are recreated whenever their dependencies change, which would break the
 * memoization of the heavy views. A stable wrapper keeps the prop identity constant
 * while always calling the latest implementation.
 */
export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}
