import { describe, it, expect } from 'vitest';
import { resolveCardDrop, type ResolveCardDropInput } from './drop-resolver';

const col = (id: number, cardIds: number[], total_cards?: number, matching_cards?: number) => ({
  id,
  cards: cardIds.map((cid) => ({ id: cid })),
  total_cards,
  matching_cards,
});

const base = (overrides: Partial<ResolveCardDropInput> = {}): ResolveCardDropInput => ({
  activeCardId: 1,
  sourceColumnId: 10,
  targetColumnId: 20,
  overIsColumnContainer: false,
  columns: [col(10, [1, 2], 2, 2), col(20, [3, 4], 2, 2)],
  filterActive: true,
  ...overrides,
});

describe('resolveCardDrop', () => {
  it('over card => before_card_id anchor (cross-column includes column_id)', () => {
    const r = resolveCardDrop(base({ overCardId: 3 }));
    expect(r).toEqual({ kind: 'anchor', payload: { column_id: 20, before_card_id: 3 } });
  });

  it('same-column over card omits column_id', () => {
    const r = resolveCardDrop(base({ sourceColumnId: 10, targetColumnId: 10, overCardId: 2, columns: [col(10, [1, 2], 2, 2)] }));
    expect(r).toEqual({ kind: 'anchor', payload: { before_card_id: 2 } });
  });

  it('container/end with safe visible anchor => after last visible', () => {
    const r = resolveCardDrop(base({ overIsColumnContainer: true }));
    expect(r).toEqual({ kind: 'anchor', payload: { column_id: 20, after_card_id: 4 } });
  });

  it('truly empty target cross-column => append', () => {
    const r = resolveCardDrop(base({ columns: [col(10, [1], 1, 1), col(20, [], 0, 0)], overIsColumnContainer: true }));
    expect(r).toEqual({ kind: 'append', payload: { column_id: 20 } });
  });

  it('truly empty target after a live dragOver write still appends', () => {
    // The live dragOver cache write inserts the active card into the empty
    // target and bumps total_cards 0 -> 1. Emptiness must still be recognised.
    const r = resolveCardDrop(base({
      filterActive: false,
      columns: [col(10, [], 0, 0), col(20, [1], 1, 1)],
      overIsColumnContainer: true,
    }));
    expect(r).toEqual({ kind: 'append', payload: { column_id: 20 } });
  });

  it('truly empty target after a live dragOver write still appends under a filter', () => {
    const r = resolveCardDrop(base({
      filterActive: true,
      columns: [col(10, [], 0, 0), col(20, [1], 1, 1)],
      overIsColumnContainer: true,
    }));
    expect(r).toEqual({ kind: 'append', payload: { column_id: 20 } });
  });

  it('hidden-only target after a live dragOver write stays blocked when real matching cards exist', () => {
    // 5 hidden cards remain in the target, 1 of them is a real matching card
    // that is not loaded (matching_cards was 2 before hover, +1 for the active
    // card inserted by dragOver = 3). Only the active card is visible.
    const r = resolveCardDrop(base({
      filterActive: true,
      columns: [col(10, [], 0, 0), col(20, [1], 6, 3)],
      overIsColumnContainer: true,
    }));
    expect(r).toEqual({ kind: 'blocked', reason: 'hidden-only-target' });
  });

  it('one-card target after a live dragOver write resolves to its existing anchor', () => {
    const r = resolveCardDrop(base({
      filterActive: false,
      columns: [col(10, [], 0, 0), col(20, [2, 1], 2, 2)],
      overIsColumnContainer: true,
    }));
    expect(r).toEqual({ kind: 'anchor', payload: { column_id: 20, after_card_id: 2 } });
  });

  it('three-card target after a live dragOver write resolves to the last anchor', () => {
    const r = resolveCardDrop(base({
      filterActive: false,
      columns: [col(10, [], 0, 0), col(20, [2, 3, 4, 1], 4, 4)],
      overIsColumnContainer: true,
    }));
    expect(r).toEqual({ kind: 'anchor', payload: { column_id: 20, after_card_id: 4 } });
  });

  it('hidden-only target blocked', () => {
    // matching_cards > 0 but no visible cards loaded: ambiguous (unloaded matching tail).
    const r = resolveCardDrop(base({ columns: [col(10, [1], 1, 1), col(20, [], 5, 2)], overIsColumnContainer: true }));
    expect(r).toEqual({ kind: 'blocked', reason: 'hidden-only-target' });
  });

  it('hidden-only filtered target with no matching cards appends to real end', () => {
    // Column has hidden non-matching cards (total 5) but none match the filter
    // (matching_cards 0). Container drop is an unambiguous append-to-end.
    const r = resolveCardDrop(base({ columns: [col(10, [1], 1, 1), col(20, [], 5, 0)], overIsColumnContainer: true }));
    expect(r).toEqual({ kind: 'append', payload: { column_id: 20 } });
  });

  it('hidden-only filtered target with no matching cards after live hover still appends', () => {
    // dragOver inserted the active card: matching_cards became 0+1, total 5+1.
    const r = resolveCardDrop(base({
      filterActive: true,
      columns: [col(10, [], 0, 0), col(20, [1], 6, 1)],
      overIsColumnContainer: true,
    }));
    expect(r).toEqual({ kind: 'append', payload: { column_id: 20 } });
  });

  it('hidden-only filtered target with unknown matching count stays blocked', () => {
    const r = resolveCardDrop(base({ columns: [col(10, [1], 1, 1), col(20, [], 5, undefined)], overIsColumnContainer: true }));
    expect(r).toEqual({ kind: 'blocked', reason: 'hidden-only-target' });
  });

  it('unknown total_cards is not truly empty after a live dragOver write (unfiltered)', () => {
    // Only the active card is loaded, but without an authoritative total the
    // column may hold unloaded cards — fail closed instead of appending.
    const r = resolveCardDrop(base({
      filterActive: false,
      columns: [col(10, [], 0, 0), col(20, [1], undefined, undefined)],
      overIsColumnContainer: true,
    }));
    expect(r).toEqual({ kind: 'blocked', reason: 'hidden-only-target' });
  });

  it('unknown total_cards with unknown matching_cards stays blocked under a filter', () => {
    const r = resolveCardDrop(base({
      filterActive: true,
      columns: [col(10, [], 0, 0), col(20, [1], undefined, undefined)],
      overIsColumnContainer: true,
    }));
    expect(r).toEqual({ kind: 'blocked', reason: 'hidden-only-target' });
  });

  it('unknown total_cards with known zero real matching appends under a filter', () => {
    // dragOver inserted the active card (matching 0 -> 1); excluding it leaves
    // no real matching cards, so append-to-real-end is unambiguous even
    // though total_cards is unknown.
    const r = resolveCardDrop(base({
      filterActive: true,
      columns: [col(10, [], 0, 0), col(20, [1], undefined, 1)],
      overIsColumnContainer: true,
    }));
    expect(r).toEqual({ kind: 'append', payload: { column_id: 20 } });
  });

  it('unloaded matching tail blocks container/end', () => {
    const r = resolveCardDrop(base({ columns: [col(10, [1], 1, 1), col(20, [3, 4], 5, 5)], overIsColumnContainer: true }));
    expect(r).toEqual({ kind: 'blocked', reason: 'unloaded-tail' });
  });

  it('unknown matching_cards fails closed for ambiguous end/container', () => {
    const r = resolveCardDrop(base({ columns: [col(10, [1], 1, 1), col(20, [3, 4], 5, undefined)], overIsColumnContainer: true }));
    expect(r).toEqual({ kind: 'blocked', reason: 'unloaded-tail' });
  });

  it('over-card allowed even when tail unloaded', () => {
    const r = resolveCardDrop(base({ columns: [col(10, [1], 1, 1), col(20, [3, 4], 5, 5)], overCardId: 3 }));
    expect(r).toEqual({ kind: 'anchor', payload: { column_id: 20, before_card_id: 3 } });
  });

  it('self-over is noop', () => {
    const r = resolveCardDrop(base({ sourceColumnId: 20, targetColumnId: 20, columns: [col(20, [1, 3], 2, 2)], overCardId: 1 }));
    expect(r).toEqual({ kind: 'noop' });
  });
});
