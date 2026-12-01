const projections = new WeakMap<object, { deps: readonly unknown[]; value: unknown }>()

/**
 * A projection every component computes from the same store state, computed once per
 * change of `deps` and handed to all of them (a per-component `useMemo` recomputes it
 * in each). `key` is the state the projection is keyed by, usually the store object it
 * reads; the entry goes when that object does. `deps` must keep their order per key.
 */
export function sharedProjection<T>(key: object, deps: readonly unknown[], compute: () => T): T {
  const held = projections.get(key)
  if (held && held.deps.length === deps.length && held.deps.every((d, i) => Object.is(d, deps[i])))
    return held.value as T
  const value = compute()
  projections.set(key, { deps, value })
  return value
}
