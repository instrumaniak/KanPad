import type { Column } from '../columns/columns.api';

export type DropResolution =
  | {
      kind: 'anchor';
      payload: { column_id?: number; before_card_id?: number; after_card_id?: number };
    }
  | { kind: 'append'; payload: { column_id: number } }
  | { kind: 'blocked'; reason: 'no-visible-anchor' | 'unloaded-tail' | 'hidden-only-target' }
  | { kind: 'noop' };

export interface ResolveCardDropInput {
  activeCardId: number;
  sourceColumnId: number;
  targetColumnId: number;
  /** Card being hovered over, if any. v1 rule: before over card. */
  overCardId?: number;
  /** True when over the column container/droppable area rather than a card. */
  overIsColumnContainer: boolean;
  columns: Array<
    Pick<Column, 'id' | 'cards' | 'total_cards' | 'matching_cards'>
  >;
  filterActive: boolean;
}

function getColumn(
  columns: ResolveCardDropInput['columns'],
  columnId: number,
) {
  return columns.find((c) => c.id === columnId);
}

function visibleLoadedCount(column: { cards: Array<{ id: number }> }) {
  return column.cards.length;
}

function effectiveTotal(
  column: { cards: Array<{ id: number }>; total_cards?: number; matching_cards?: number },
  filterActive: boolean,
): number | undefined {
  const visible = visibleLoadedCount(column);
  if (!filterActive) {
    return typeof column.total_cards === 'number' ? column.total_cards : visible;
  }
  if (typeof column.matching_cards === 'number') return column.matching_cards;
  return undefined;
}

function isTrulyEmpty(
  column: { total_cards?: number; cards: Array<{ id: number }> },
  activeCardId: number,
) {
  // A live dragOver write has already inserted the dragged card into the
  // target and bumped its authoritative counts. Remove the active card before
  // testing emptiness, otherwise an originally empty column looks occupied and
  // its drop is blocked as "hidden-only" (no other visible anchor exists).
  const activeIsInTarget = column.cards.some((c) => c.id === activeCardId);
  const others = column.cards.filter((c) => c.id !== activeCardId);
  // Unknown authoritative count: not provably empty. Fail closed (the caller
  // falls through to the visible-anchor / hidden-only guards below) rather
  // than treating "only the active card is loaded" as "no other cards exist".
  if (typeof column.total_cards !== 'number') return false;
  const authoritative = Math.max(0, column.total_cards - (activeIsInTarget ? 1 : 0));
  return authoritative === 0 && others.length === 0;
}

/**
 * Pure drop resolver for board card DnD (T053).
 * Container-over maps to after last visible loaded anchor.
 * Top/start only via over-first-card (before over card). No pointer midpoint.
 */
export function resolveCardDrop(input: ResolveCardDropInput): DropResolution {
  const {
    activeCardId,
    sourceColumnId,
    targetColumnId,
    overCardId,
    overIsColumnContainer,
    columns,
    filterActive,
  } = input;

  const target = getColumn(columns, targetColumnId);
  if (!target) {
    return { kind: 'blocked', reason: 'no-visible-anchor' };
  }

  const crossColumn = sourceColumnId !== targetColumnId;
  const columnIdPayload = crossColumn ? { column_id: targetColumnId } : {};

  // Truly empty target column: unambiguous append for cross-column moves.
  if (isTrulyEmpty(target, activeCardId)) {
    if (crossColumn) {
      return { kind: 'append', payload: { column_id: targetColumnId } };
    }
    // Same-column into empty column shouldn't happen, but block safely.
    return { kind: 'blocked', reason: 'hidden-only-target' };
  }

  // Exclude active card from anchor candidates (may be present during live dragOver).
  const visibleAnchors = target.cards.filter((c) => c.id !== activeCardId);
  const visibleCount = visibleAnchors.length;
  const actualVisibleCount = target.cards.length;

  // Over a specific visible card: v1 => before that card.
  if (overCardId !== undefined && !overIsColumnContainer) {
    if (overCardId === activeCardId) return { kind: 'noop' };
    const overIndex = visibleAnchors.findIndex((c) => c.id === overCardId);
    if (overIndex === -1) {
      return { kind: 'blocked', reason: 'no-visible-anchor' };
    }
    return {
      kind: 'anchor',
      payload: { ...columnIdPayload, before_card_id: overCardId },
    };
  }

  // Container/end drop.
  if (visibleCount === 0) {
    if (filterActive) {
      // Live dragOver may have inserted the active card and bumped matching_cards
      // by 1. Exclude it so a hidden-only/no-match target is still recognized.
      const activeIsInTarget = target.cards.some((c) => c.id === activeCardId);
      const realMatching = typeof target.matching_cards === 'number'
        ? Math.max(0, target.matching_cards - (activeIsInTarget ? 1 : 0))
        : undefined;
      if (realMatching === 0) {
        // Visually empty under the active filter and no real cards match the
        // filter. The column still has hidden non-matching cards (truly-empty
        // was handled above). Appending to the real end is unambiguous.
        if (crossColumn) {
          return { kind: 'append', payload: { column_id: targetColumnId } };
        }
        return { kind: 'blocked', reason: 'hidden-only-target' };
      }
    }
    // Unknown matching state or unloaded/hidden matching cards: fail closed.
    return { kind: 'blocked', reason: 'hidden-only-target' };
  }

  if (filterActive) {
    const eff = effectiveTotal(target, filterActive);
    if (eff === undefined) {
      return { kind: 'blocked', reason: 'unloaded-tail' };
    }
    if (actualVisibleCount < eff) {
      return { kind: 'blocked', reason: 'unloaded-tail' };
    }
  } else {
    const eff = effectiveTotal(target, false);
    if (eff !== undefined && actualVisibleCount < eff) {
      return { kind: 'blocked', reason: 'unloaded-tail' };
    }
  }

  const lastVisible = visibleAnchors[visibleCount - 1];
  if (!lastVisible) return { kind: 'blocked', reason: 'no-visible-anchor' };

  return {
    kind: 'anchor',
    payload: { ...columnIdPayload, after_card_id: lastVisible.id },
  };
}
