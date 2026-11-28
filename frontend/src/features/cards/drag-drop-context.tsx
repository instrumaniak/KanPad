import {
  DragDropProvider,
  DragOverlay,
  useDragDropManager,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/react';
import { isSortable } from '@dnd-kit/react/sortable';
import {
  KeyboardSensor,
  PointerActivationConstraints,
  PointerSensor,
  type DropAnimation,
} from '@dnd-kit/dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '@/hooks/use-prefers-reduced-motion';
import { useAnchorMoveCard, type Card } from './use-cards';
import type { DragData } from './use-cards';
import { useToast } from '@/components/ui/use-toast';
import { useQueryClient } from '@tanstack/react-query';
import type { Column } from '../columns/columns.api';
import { CardPreview } from './card-preview';
import { moveCardToColumn } from './drag-over-cache';
import { DragDisabledContext } from './drag-disabled-context';
import { columnQueryKey, hasBoardColumnFilters, type BoardColumnFilters } from '../columns/use-columns';
import { resolveCardDrop } from './drop-resolver';

function scheduleFrame(cb: () => void): number {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    return globalThis.requestAnimationFrame(cb);
  }
  return globalThis.setTimeout(cb, 16) as unknown as number;
}

function cancelFrame(id: number): void {
  if (typeof globalThis.cancelAnimationFrame === 'function') {
    globalThis.cancelAnimationFrame(id);
    return;
  }
  globalThis.clearTimeout(id);
}

function getCardIdFromDndId(id: string | number): number | undefined {
  if (typeof id === 'number') return id;
  if (id.startsWith('card-')) {
    const parsed = Number(id.slice(5));
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  const parsed = Number(id);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/**
 * The column outline is driven from the synchronously captured dragOver target
 * rather than a reactive hook, so it cannot flicker when signals/React batch
 * a re-render mid-drag. CSS consumes the attribute (see index.css).
 */
function setColumnDropHighlight(columnId: number | undefined): void {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('[data-testid="column-droppable"]').forEach((element) => {
    const owner = element.closest('[data-column-id]')?.getAttribute('data-column-id');
    if (columnId !== undefined && owner === String(columnId)) {
      element.setAttribute('data-drop-target', '');
    } else {
      element.removeAttribute('data-drop-target');
    }
  });
}

function columnsSignature(columns: Column[] | undefined): string {
  return JSON.stringify(columns?.map((col) => col.cards.map((card) => card.id)) ?? []);
}

function getColumnIdFromDndId(id: string | number): number | undefined {
  if (typeof id === 'number') return id;
  if (id.startsWith('column-')) {
    const parsed = Number(id.slice(7));
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
}

type OverData = { columnId?: number; card?: Card; index?: number };

/**
 * Snapshot of a dragOver event. `event.operation.source`/`target` are LIVE
 * entity references in @dnd-kit/react — their `data` may change before the
 * deferred (rAF) handler runs. We copy the fields we need synchronously.
 */
interface PendingDragOver {
  sourceData: DragData;
  targetId: string | number;
  targetData: OverData;
}

/**
 * Keyboard sorting without OptimisticSortingPlugin: arrow keys move the card
 * in the canonical React Query cache (one row/column per press), which updates
 * `useSortable`'s index/group props and therefore the drop anchor at dragEnd.
 */
function KeyboardSortController({
  activeKeyRef,
  filterActiveRef,
  onMove,
}: {
  activeKeyRef: React.MutableRefObject<readonly unknown[]>;
  filterActiveRef: React.MutableRefObject<boolean>;
  onMove: (message: string) => void;
}) {
  const manager = useDragDropManager();
  const queryClient = useQueryClient();
  const indexRef = useRef<number | null>(null);
  const sourceIdRef = useRef<string | number | null>(null);

  useEffect(() => {
    if (!manager) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const operation = manager.dragOperation;
      const source = operation.source;
      if (!source || operation.status.idle) {
        indexRef.current = null;
        sourceIdRef.current = null;
        return;
      }
      if (!(operation.activatorEvent instanceof KeyboardEvent)) return;
      if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();

      const data = source.data as DragData;
      // T053 locked rule: use the key captured at drag start, never current
      // filters (a mid-drag filter change must not retarget this gesture).
      const key = activeKeyRef.current as unknown as unknown[];
      const columns = queryClient.getQueryData<Column[]>(key);
      if (!columns) return;
      if (sourceIdRef.current !== source.id) {
        sourceIdRef.current = source.id;
        indexRef.current = isSortable(source) ? source.sortable.index : (data.index ?? 0);
      }

      const columnIndex = columns.findIndex((col) => col.id === (data.card?.column_id ?? data.sourceColumnId));
      if (columnIndex === -1) return;
      let targetColumnIndex = columnIndex;
      let targetIndex = indexRef.current ?? 0;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const length = columns[columnIndex].cards.length;
        const next = Math.min(length - 1, Math.max(0, targetIndex + (event.key === 'ArrowDown' ? 1 : -1)));
        if (next === targetIndex) return;
        targetIndex = next;
      } else {
        targetColumnIndex = Math.min(
          columns.length - 1,
          Math.max(0, columnIndex + (event.key === 'ArrowRight' ? 1 : -1)),
        );
        if (targetColumnIndex === columnIndex) return;
      }

      const targetColumn = columns[targetColumnIndex];
      const withoutActive = targetColumn.cards.filter((c) => c.id !== data.cardId);
      const insertIndex = Math.max(0, Math.min(targetIndex, withoutActive.length));
      const next = moveCardToColumn(
        columns,
        data.cardId,
        targetColumn.id,
        insertIndex,
        data.card,
        { filterActive: filterActiveRef.current },
      );
      // Always sync the ref, even for a clamped no-op, otherwise a move into a
      // shorter column leaves indexRef stuck beyond the new list length.
      indexRef.current = insertIndex;
      onMove(`${data.card.title} moved to position ${insertIndex + 1} of ${targetColumn.name}`);
      if (next === columns) return;
      queryClient.setQueryData<Column[]>(key, next);
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      indexRef.current = null;
      sourceIdRef.current = null;
    };
  }, [manager, queryClient, activeKeyRef, filterActiveRef, onMove]);

  return null;
}

interface DragDropContextProps {
  boardId: number;
  children: React.ReactNode;
  disabled?: boolean;
  filters?: BoardColumnFilters;
}

export function DragDropContext({ boardId, children, disabled = false, filters }: DragDropContextProps) {
  const anchorMove = useAnchorMoveCard(boardId);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [activeCard, setActiveCard] = useState<Card | null>(null);
  const [dragSource, setDragSource] = useState<{ columnId: number; index: number } | null>(null);
  const [blockedStatus, setBlockedStatus] = useState('');
  const [keyboardStatus, setKeyboardStatus] = useState('');
  const activeKeyRef = useRef<readonly unknown[]>(columnQueryKey(boardId, filters));
  const filterActive = hasBoardColumnFilters(filters);
  const filterActiveRef = useRef(filterActive);
  const initialColumnsRef = useRef('');
  const onKeyboardMove = useCallback((message: string) => setKeyboardStatus(message), []);
  const prefersReducedMotion = usePrefersReducedMotion();

  // NB: activeKeyRef is refreshed ONLY in handleDragStart (T053 locked rule —
  // "derive activeKey at drag start"). Refreshing it on filter change would let
  // a mid-drag filter change silently re-target this drag's cache reads/writes;
  // board-scoped prefix invalidation on settle converges instead.

  const dropAnimation: DropAnimation = useMemo(() => ({
    // Reduced-motion contract: keep a ~1ms drop animation (instead of `null`)
    // so the overlay teardown path is identical for both motion preferences.
    duration: prefersReducedMotion ? 1 : 300,
    easing: prefersReducedMotion ? 'linear' : 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  }), [prefersReducedMotion]);

  // Modern sensors are constructors/descriptors, not instances. Keep the
  // descriptor list stable (a memoized array, not a fresh function/descriptor
  // per render — the manager reassigns sensors when the descriptor identity
  // changes). Mouse/pen keep the legacy 5px activation distance; touch keeps
  // the 750ms / 8px long-press (longer than Radix's 700ms context-menu press).
  const activationConstraints = useCallback((event: PointerEvent) => {
    if (event.pointerType === 'touch') {
      return [new PointerActivationConstraints.Delay({ value: 750, tolerance: 8 })];
    }
    return [new PointerActivationConstraints.Distance({ value: 5 })];
  }, []);
  const sensors = useMemo(() => [
    PointerSensor.configure({ activationConstraints }),
    // Keep Space/Enter activation + Escape cancel, but drive arrow movement
    // ourselves: the built-in keyboard plugin relies on mounted rects and
    // cannot traverse a virtualized window.
    KeyboardSensor.configure({
      keyboardCodes: {
        start: ['Space', 'Enter'],
        end: ['Space', 'Enter', 'Tab'],
        cancel: ['Escape'],
        up: [],
        down: [],
        left: [],
        right: [],
      },
    }),
  ], [activationConstraints]);

  // The legacy provider had no custom announcements; modern Accessibility
  // applies role/tabIndex/aria-* to the activator and owns the default live
  // region. Blocked feedback stays on our own polite `dnd-blocked-status`
  // region below (with a nonce so repeated identical blocks re-announce).
  const getColumns = useCallback((): Column[] | undefined => {
    return queryClient.getQueryData<Column[]>(activeKeyRef.current as unknown[]);
  }, [queryClient]);

  const invalidateBoard = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['columns', boardId] });
    queryClient.invalidateQueries({ queryKey: ['board-cards', boardId] });
  }, [queryClient, boardId]);

  const announceBlocked = useCallback((reason?: string) => {
    if (filterActive) {
      // Toggle a zero-width space against the CURRENT text so repeated
      // identical blocks always produce a new live-region value.
      setBlockedStatus((prev) => (
        `Can't drop here while filters are active.${prev.endsWith('\u200b') ? '' : '\u200b'}`
      ));
      toast({ title: "Can't drop here while filters are active." });
    } else {
      const title = reason === 'unloaded-tail'
        ? 'Load more cards before dropping at the end of this column'
        : "Can't drop here";
      toast({ title, type: 'error' });
    }
  }, [toast, filterActive]);

  const pendingDragOverRef = useRef<PendingDragOver | null>(null);
  const rafIdRef = useRef<number | null>(null);
  // OptimisticSortingPlugin sets the drop target back to the SOURCE after a
  // live reorder, so the dragEnd target alone cannot describe the drop. Keep
  // the last real (non-source) target seen during the drag.
  const lastTargetRef = useRef<{ id: string | number; data: OverData } | null>(null);
  // A live cache write already reflects the intended final order, so the
  // drop-time "currentIndex === insertIndex" no-op guard must not suppress the
  // server mutation (the server has not seen the move yet).
  const liveDragOverRef = useRef(false);
  const clearTimerRef = useRef<number | null>(null);

  const cancelPendingDragOver = useCallback(() => {
    pendingDragOverRef.current = null;
    if (rafIdRef.current !== null) {
      cancelFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  useEffect(() => () => {
    setColumnDropHighlight(undefined);
    cancelPendingDragOver();
    if (clearTimerRef.current !== null) globalThis.clearTimeout(clearTimerRef.current);
  }, [cancelPendingDragOver]);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setColumnDropHighlight(undefined);
    cancelPendingDragOver();
    if (clearTimerRef.current !== null) {
      globalThis.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
    lastTargetRef.current = null;
    liveDragOverRef.current = false;
    activeKeyRef.current = columnQueryKey(boardId, filters);
    filterActiveRef.current = filterActive;
    initialColumnsRef.current = columnsSignature(getColumns());
    setKeyboardStatus('');
    const activeData = event.operation.source?.data as (DragData & { index?: number }) | undefined;
    if (activeData?.card) {
      setActiveCard(activeData.card);
      setDragSource({
        columnId: activeData.sourceColumnId,
        index: activeData.index ?? 0,
      });
    }
  }, [cancelPendingDragOver, boardId, filters, filterActive, getColumns]);

  const applyDragOver = useCallback((pending: PendingDragOver) => {
    const { sourceData: activeData, targetId, targetData } = pending;
    if (!activeData?.card) return;

    const cardId = activeData.cardId;
    const columns = getColumns();
    if (!columns) return;

    let sourceColumn: Column | undefined;
    for (const col of columns) {
      if (col.cards.some((c) => c.id === cardId)) {
        sourceColumn = col;
        break;
      }
    }
    if (!sourceColumn) return;

    let targetColumnId: number | undefined;
    const overColumnId = targetData?.columnId;

    if (overColumnId !== undefined) {
      targetColumnId = overColumnId;
    } else {
      const overCardId = getCardIdFromDndId(targetId) ?? targetData?.card?.id;
      for (const col of columns) {
        if (col.cards.some((c) => c.id === overCardId)) {
          targetColumnId = col.id;
          break;
        }
      }
      if (targetColumnId === undefined) {
        targetColumnId = getColumnIdFromDndId(targetId) ?? sourceColumn.id;
      }
    }
    if (targetColumnId === undefined) return;

    // Same- and cross-column live reordering both flow through this cache
    // write. moveCardToColumn returns the same array for a steady hover.
    const targetColumn = columns.find((col) => col.id === targetColumnId);
    if (!targetColumn) return;

    const targetCards = targetColumn.cards;
    let insertIndex: number;
    if (targetData?.card) {
      const cardIdx = targetCards.findIndex((c) => c.id === targetData.card!.id);
      insertIndex = cardIdx !== -1 ? cardIdx : targetCards.length;
    } else {
      insertIndex = targetCards.length;
    }
    const next = moveCardToColumn(columns, cardId, targetColumnId, insertIndex, activeData.card, { filterActive });
    if (next === columns) return;
    liveDragOverRef.current = true;
    queryClient.setQueryData<Column[]>(activeKeyRef.current as unknown[], next);
  }, [getColumns, queryClient, filterActive]);

  const flushPendingDragOver = useCallback(() => {
    rafIdRef.current = null;
    const pending = pendingDragOverRef.current;
    pendingDragOverRef.current = null;
    if (pending) applyDragOver(pending);
  }, [applyDragOver]);

  const handleDragOver = useCallback((event: DragOverEvent) => {
    const { source, target } = event.operation;
    if (!source || !target) {
      pendingDragOverRef.current = null;
      return;
    }
    // Snapshot BEFORE deferring: source/target are live entity references.
    const targetData = { ...((target.data ?? {}) as OverData) };
    const sourceCard = (source.data as DragData)?.card;
    pendingDragOverRef.current = {
      sourceData: {
        ...(source.data as DragData),
        ...(sourceCard ? { card: { ...sourceCard } } : {}),
      },
      targetId: target.id,
      targetData,
    };
    if (target.id !== source.id) {
      lastTargetRef.current = { id: target.id, data: targetData };
    }
    const targetColumnId = targetData.columnId ?? (targetData as DragData).card?.column_id;
    setColumnDropHighlight(targetColumnId ?? getColumnIdFromDndId(target.id));
    // Never let a per-entity plugin relocate the React-owned wrapper; all
    // ordering is owned by the cache write below.
    event.preventDefault();

    if (rafIdRef.current === null) {
      rafIdRef.current = scheduleFrame(flushPendingDragOver);
    }
  }, [flushPendingDragOver]);

  const handleDragEnd = useCallback(async (event: DragEndEvent) => {
    setColumnDropHighlight(undefined);
    cancelPendingDragOver();
    const { operation, canceled } = event;
    const source = operation.source;
    const target = operation.target;
    const activeData = source?.data as (DragData & { index?: number }) | undefined;
    // Snapshot the live target before any await.
    let targetId = target?.id;
    let targetData = { ...((target?.data ?? {}) as OverData) };
    const animationDuration = prefersReducedMotion ? 1 : 300;

    if (canceled) {
      // Replaces legacy onDragCancel: roll back any live dragOver cache writes.
      setActiveCard(null);
      setDragSource(null);
      invalidateBoard();
      return;
    }

    clearTimerRef.current = globalThis.setTimeout(() => {
      clearTimerRef.current = null;
      setActiveCard(null);
      setDragSource(null);
    }, animationDuration) as unknown as number;

    // With no optimistic-sorting plugin, keyboard drags may end with a null or
    // self target. Fall back to the last real target, then to the source's own
    // data (its `card.column_id` already reflects any live cross-column move).
    if ((targetId === undefined || targetId === null || (source && String(targetId) === String(source.id)))
      && lastTargetRef.current) {
      targetId = lastTargetRef.current.id;
      targetData = lastTargetRef.current.data;
    } else if (targetId === undefined || targetId === null) {
      if (!source) {
        invalidateBoard();
        return;
      }
      targetId = source.id;
      targetData = { ...(source.data as OverData) };
    }

    if (!activeData?.card || !dragSource) {
      invalidateBoard();
      return;
    }

    const cardId = activeData.cardId;
    const columns = getColumns();
    if (!columns) {
      invalidateBoard();
      return;
    }
    // Dragged away and back (or a keyboard round-trip): the cache already
    // matches the drag-start order, so no server mutation is needed.
    if (liveDragOverRef.current && columnsSignature(columns) === initialColumnsRef.current) {
      invalidateBoard();
      return;
    }

    const sourceColumnId = dragSource.columnId;
    const sourceColumn = columns.find((col) => col.id === sourceColumnId);
    if (!sourceColumn) {
      invalidateBoard();
      return;
    }

    let targetColumnId: number | undefined;
    const overColumnId = targetData?.columnId;

    if (overColumnId !== undefined) {
      targetColumnId = overColumnId;
    } else {
      const overCardId = getCardIdFromDndId(targetId) ?? targetData?.card?.id;
      for (const col of columns) {
        if (col.cards.some((c) => c.id === overCardId)) {
          targetColumnId = col.id;
          break;
        }
      }
      if (targetColumnId === undefined) {
        targetColumnId = getColumnIdFromDndId(targetId) ?? sourceColumn.id;
      }
    }
    if (targetColumnId === undefined) {
      invalidateBoard();
      return;
    }

    let overCardId = targetData?.card?.id ?? getCardIdFromDndId(targetId);
    let overIsColumnContainer = getColumnIdFromDndId(targetId) !== undefined || (overColumnId !== undefined && !targetData?.card);

    // Same-column: OptimisticSortingPlugin physically reorders the rendered
    // cards and then re-targets the drag at its own source, so the collision
    // target no longer describes the user's intent. Derive the anchor from the
    // sortable's tracked index (works across the virtualized window, which may
    // not contain the next row) against the same cache the resolver reads.
    if (sourceColumnId === targetColumnId && source && isSortable(source)) {
      const { index: currentIndex, initialIndex } = source.sortable;
      if (currentIndex !== initialIndex) {
        const anchors = (columns.find((col) => col.id === targetColumnId)?.cards ?? [])
          .filter((c) => c.id !== cardId);
        const anchor = anchors[currentIndex];
        overCardId = anchor?.id;
        overIsColumnContainer = anchor === undefined;
      }
    }

    const resolution = resolveCardDrop({
      activeCardId: cardId,
      sourceColumnId,
      targetColumnId,
      overCardId: overIsColumnContainer ? undefined : overCardId,
      overIsColumnContainer: !!overIsColumnContainer,
      columns: columns.map((c) => ({
        id: c.id,
        cards: c.cards,
        total_cards: (c as Column & { total_cards?: number }).total_cards,
        matching_cards: (c as Column & { matching_cards?: number }).matching_cards,
      })),
      filterActive,
    });

    if (resolution.kind === 'noop') {
      // No-op: but if live rearrangement happened during dragOver, rollback.
      invalidateBoard();
      return;
    }

    if (resolution.kind === 'blocked') {
      announceBlocked(resolution.reason);
      invalidateBoard();
      return;
    }

    // Compute optimistic target index for visual placement.
    const targetColumn = columns.find((col) => col.id === targetColumnId);
    if (!targetColumn) {
      invalidateBoard();
      return;
    }

    const payload = resolution.payload;
    const isSameColumn = sourceColumnId === targetColumnId;

    const targetWithoutActive = targetColumn.cards.filter((c) => c.id !== cardId);
    let insertIndex = targetWithoutActive.length;
    if ('before_card_id' in payload && payload.before_card_id !== undefined) {
      const idx = targetWithoutActive.findIndex((c) => c.id === payload.before_card_id);
      insertIndex = idx === -1 ? targetWithoutActive.length : idx;
    } else if ('after_card_id' in payload && payload.after_card_id !== undefined) {
      const idx = targetWithoutActive.findIndex((c) => c.id === payload.after_card_id);
      insertIndex = idx === -1 ? targetWithoutActive.length : idx + 1;
    }

    // Keyboard drags write directly from the controller, so treat them like a
    // live write: the server still needs the final anchor mutation.
    const keyboardDrag = operation.activatorEvent instanceof KeyboardEvent;
    if (isSameColumn && !liveDragOverRef.current && !keyboardDrag) {
      const currentIndex = sourceColumn.cards.findIndex((c) => c.id === cardId);
      if (currentIndex === insertIndex) {
        invalidateBoard();
        return;
      }
    }

    // Optimistic update on captured active key only.
    const activeKey = activeKeyRef.current;
    const optimistic = (old: Column[] | undefined) => {
      if (!old) return old;
      return moveCardToColumn(old, cardId, targetColumnId, insertIndex, activeData.card, { filterActive });
    };

    try {
      await anchorMove.mutateAsync({
        id: cardId,
        data: payload,
        activeKey,
        optimistic,
      });
      toast({ title: isSameColumn ? 'Card reordered' : 'Card moved', type: 'success' });
    } catch {
      toast({ title: isSameColumn ? 'Failed to reorder card' : 'Failed to move card', type: 'error' });
      invalidateBoard();
    }
  }, [dragSource, anchorMove, toast, getColumns, prefersReducedMotion, cancelPendingDragOver, invalidateBoard, announceBlocked, filterActive]);

  return (
    <DragDisabledContext.Provider value={disabled}>
      <DragDropProvider
        sensors={sensors}
        onDragStart={disabled ? undefined : handleDragStart}
        onDragOver={disabled ? undefined : handleDragOver}
        onDragEnd={disabled ? undefined : handleDragEnd}
      >
        {children}
        <KeyboardSortController
          activeKeyRef={activeKeyRef}
          filterActiveRef={filterActiveRef}
          onMove={onKeyboardMove}
        />
        <div
          data-testid="dnd-keyboard-status"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
        >
          {keyboardStatus}
        </div>
        <div
          data-testid="dnd-blocked-status"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
        >
          {blockedStatus}
        </div>
        <DragOverlay dropAnimation={dropAnimation}>
          {activeCard ? (
            <div className="rounded border bg-card p-3 text-sm shadow-xl opacity-90 scale-105 cursor-grabbing w-full max-w-[280px]">
              <CardPreview card={activeCard} />
            </div>
          ) : null}
        </DragOverlay>
      </DragDropProvider>
    </DragDisabledContext.Provider>
  );
}
