import type { Plugins } from '@dnd-kit/abstract';

/**
 * The default OptimisticSortingPlugin physically moves React-owned DOM nodes
 * with `insertAdjacentElement`, which leaves orphaned/ghost nodes behind when
 * React Query refetches. All sorting state lives in the React Query cache
 * instead (rAF-batched `setQueryData` + `event.preventDefault()` on dragOver).
 * Stable module-level reference so its identity never changes during a drag.
 * Shared by card and column sortables (T055).
 */
export const NO_SORTING_PLUGINS: Plugins = [];
