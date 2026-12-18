import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import type { Card } from './use-cards';
import type { Column } from '../columns/columns.api';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { DragDropContext } from './drag-drop-context';
import React from 'react';
import type { DropAnimation } from '@dnd-kit/dom';
import { KeyboardSensor, PointerSensor, PointerActivationConstraints } from '@dnd-kit/dom';

const mockMutations = vi.hoisted(() => ({
  anchorMoveMutateAsync: vi.fn().mockResolvedValue({}),
  reorderColumnMutateAsync: vi.fn().mockResolvedValue({}),
}));

vi.mock('./use-cards', async () => {
  const actual = await vi.importActual<typeof import('./use-cards')>('./use-cards');
  const { useQueryClient } = await import('@tanstack/react-query');
  return {
    ...actual,
    useAnchorMoveCard: () => {
      const qc = useQueryClient();
      return {
        mutateAsync: async (args: { id: number; data: unknown; activeKey: readonly unknown[]; optimistic?: (old: unknown) => unknown }) => {
          mockMutations.anchorMoveMutateAsync(args);
          if (args?.optimistic && args?.activeKey) {
            qc.setQueryData(args.activeKey as unknown[], args.optimistic as (old: unknown) => unknown);
          }
          return {};
        },
      };
    },
  };
});

vi.mock('../columns/use-columns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../columns/use-columns')>();
  const { useQueryClient } = await import('@tanstack/react-query');
  return {
    ...actual,
    useReorderColumn: () => {
      const qc = useQueryClient();
      return {
        mutateAsync: async (args: {
          id: number;
          position: number;
          activeKey: readonly unknown[];
          optimistic?: (old: unknown) => unknown;
        }) => {
          await mockMutations.reorderColumnMutateAsync(args);
          if (args?.optimistic && args?.activeKey) {
            qc.setQueryData(args.activeKey as unknown[], args.optimistic as (old: unknown) => unknown);
          }
          return {};
        },
      };
    },
  };
});

const fakeManager = vi.hoisted(() => ({ current: null as unknown }));

const toastSpy = vi.hoisted(() => vi.fn());

vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: toastSpy }),
}));

function CacheObserver({ queryKey, seed }: { queryKey: unknown[]; seed: Column[] }) {
  // An active observer makes invalidateQueries() actually refetch, so cancel
  // rollback can be asserted on cache state rather than only on the call.
  useQuery({
    queryKey,
    queryFn: async () => seed.map((col) => ({ ...col, cards: [...col.cards] })),
    staleTime: 0,
  });
  return null;
}

// Captures the props passed to DragDropProvider so tests can drive synthetic
// modern dnd-kit events without simulating pointer input.
const dndHandlers = vi.hoisted(() => ({
  current: null as null | {
    onDragStart?: (event: unknown) => void;
    onDragOver?: (event: unknown) => void;
    onDragEnd?: (event: unknown) => void;
    sensors?: Array<Record<string, unknown>> | ((defaults: unknown[]) => Array<Record<string, unknown>>);
  },
}));

const sensorDescriptors = vi.hoisted(() => ({ current: [] as Array<Record<string, unknown>> }));
const overlayRenders = vi.hoisted(() => ({ count: 0 }));
const rafQueue = vi.hoisted(() => ({ queue: [] as Array<() => void> }));
const dragOverlayProps = vi.hoisted(() => ({ dropAnimation: null as DropAnimation | null }));

vi.mock('@dnd-kit/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/react')>();
  const { PointerSensor: RealPointerSensor, KeyboardSensor: RealKeyboardSensor } = await import('@dnd-kit/dom');
  return {
    ...actual,
    DragDropProvider: ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) => {
      dndHandlers.current = props as typeof dndHandlers.current;
      if (Array.isArray(props.sensors)) {
        sensorDescriptors.current = props.sensors;
      } else if (typeof props.sensors === 'function') {
        sensorDescriptors.current = (props.sensors as (d: unknown[]) => Array<Record<string, unknown>>)([
          RealPointerSensor,
          RealKeyboardSensor,
        ]);
      }
      return <div data-testid="dnd-context">{children}</div>;
    },
    DragOverlay: vi.fn(({ dropAnimation, children }) => {
      overlayRenders.count += 1;
      dragOverlayProps.dropAnimation = dropAnimation;
      return <div data-testid="drag-overlay">{children}</div>;
    }),
    useDragDropManager: () => fakeManager.current,
  };
});

const renderWithProviders = (component: React.ReactElement) => {
  const queryClient = new QueryClient();
  return render(<QueryClientProvider client={queryClient}>{component}</QueryClientProvider>);
};

describe('DragDropContext', () => {
  let originalMatchMedia: typeof window.matchMedia;
  beforeEach(() => {
    originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    dragOverlayProps.dropAnimation = null;
    overlayRenders.count = 0;
    sensorDescriptors.current = [];
    mockMutations.anchorMoveMutateAsync.mockClear();
    toastSpy.mockClear();
  });
  afterEach(() => {
    if (originalMatchMedia) {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: originalMatchMedia,
      });
    }
  });

  it('renders children', () => {
    renderWithProviders(
      <DragDropContext boardId={1}>
        <div data-testid="children">Drag content</div>
      </DragDropContext>
    );
    expect(screen.getByTestId('children')).toBeInTheDocument();
  });

  it('configures PointerSensor with 5px mouse distance and a 750ms/8px touch long-press, keeping KeyboardSensor', () => {
    renderWithProviders(
      <DragDropContext boardId={1}>
        <div>Content</div>
      </DragDropContext>
    );

    expect(sensorDescriptors.current).toHaveLength(2);
    expect(sensorDescriptors.current.some((d) => d === KeyboardSensor || d.plugin === KeyboardSensor)).toBe(true);
    const descriptor = sensorDescriptors.current.find((d) => d.plugin === PointerSensor);
    expect(descriptor).toBeDefined();
    const activationConstraints = descriptor!.options!.activationConstraints as (e: { pointerType: string }) => unknown[];
    const touch = activationConstraints({ pointerType: 'touch' });
    expect(touch).toHaveLength(1);
    expect(touch[0]).toBeInstanceOf(PointerActivationConstraints.Delay);
    expect((touch[0] as { options: { value: number; tolerance: number } }).options).toEqual({ value: 750, tolerance: 8 });

    const mouse = activationConstraints({ pointerType: 'mouse' });
    expect(mouse).toHaveLength(1);
    expect(mouse[0]).toBeInstanceOf(PointerActivationConstraints.Distance);
    expect((mouse[0] as { options: { value: number } }).options).toEqual({ value: 5 });
  });

  it('provides bounce easing drop animation to exactly one DragOverlay', () => {
    renderWithProviders(
      <DragDropContext boardId={1}>
        <div>Content</div>
      </DragDropContext>
    );
    expect(overlayRenders.count).toBe(1);
    expect(dragOverlayProps.dropAnimation).toBeDefined();
    expect(dragOverlayProps.dropAnimation!.duration).toBe(300);
    expect(dragOverlayProps.dropAnimation!.easing).toBe('cubic-bezier(0.34, 1.56, 0.64, 1)');
  });

  // P4 — dragOver cache-write throttling (T021)
  describe('dragOver cache writes', () => {
    beforeEach(() => {
      rafQueue.queue = [];
      vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
        rafQueue.queue.push(cb);
        return rafQueue.queue.length;
      });
      vi.stubGlobal('cancelAnimationFrame', () => {
        rafQueue.queue = [];
      });
      dndHandlers.current = null;
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    const makeCard = (id: number, columnId: number, position: number): Card => ({
      id,
      title: `Card ${id}`,
      column_id: columnId,
      position,
      has_description: false,
      labels: [],
      due_date: null,
      checklist_progress: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    });

    // Production columns always carry authoritative counts; seed them from the
    // loaded cards unless a test specifically exercises unknown counts.
    const makeColumn = (id: number, position: number, cards: Card[], omitCounts = false): Column => ({
      id,
      name: `Col ${id}`,
      position,
      board_id: 1,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      cards,
      ...(omitCounts ? {} : { total_cards: cards.length, matching_cards: cards.length }),
    } as Column);

    const seedColumns = (queryClient: QueryClient, key: unknown[] = ['columns', 1], omitCounts = false) => {
      const cardA = makeCard(10, 1, 0);
      const cardB = makeCard(11, 1, 1);
      const cardC = makeCard(12, 2, 0);
      queryClient.setQueryData<Column[]>(key, [
        makeColumn(1, 0, [cardA, cardB], omitCounts),
        makeColumn(2, 1, [cardC], omitCounts),
        makeColumn(3, 2, [], omitCounts),
      ]);
      return { cardA, cardB, cardC };
    };

    const renderHarness = (options?: { filters?: { search: string }; key?: unknown[]; observe?: boolean; omitCounts?: boolean }) => {
      const queryClient = new QueryClient();
      const key = options?.key ?? ['columns', 1];
      seedColumns(queryClient, key, options?.omitCounts ?? false);
      const seeded = queryClient.getQueryData<Column[]>(key)!;
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
      const setQueryDataSpy = vi.spyOn(queryClient, 'setQueryData');
      render(
        <QueryClientProvider client={queryClient}>
          <DragDropContext boardId={1} filters={options?.filters}>
            <div>Board</div>
            {options?.observe ? <CacheObserver queryKey={key} seed={seeded} /> : null}
          </DragDropContext>
        </QueryClientProvider>,
      );
      return { queryClient, setQueryDataSpy, invalidateSpy, key, seeded };
    };

    const source = (card: Card) => ({
      id: `card-${card.id}`,
      data: { cardId: card.id, sourceColumnId: card.column_id, card, index: 0 },
    });

    const startDrag = (card: Card, index = 0) => {
      act(() => {
        dndHandlers.current?.onDragStart?.({
          operation: { source: { ...source(card), data: { ...source(card).data, index } } },
        });
      });
    };

    const dragOverToColumn = (columnId: number) => {
      act(() => {
        dndHandlers.current?.onDragOver?.({
          operation: {
            source: source(makeCard(10, 1, 0)),
            target: { id: `column-${columnId}`, data: { columnId } },
          },
          preventDefault: () => {},
        });
      });
    };

    const flushRaf = () => {
      act(() => {
        const cb = rafQueue.queue.shift();
        if (cb) cb();
      });
    };

    const flushAllRaf = () => {
      let ticks = 0;
      while (rafQueue.queue.length > 0) {
        ticks += 1;
        if (ticks > 50) throw new Error('flushAllRaf: rAF callback kept re-scheduling itself');
        flushRaf();
      }
    };

    it('coalesces a synthetic >=30-event cross-column dragOver burst into <= 1 write per rAF tick', () => {
      const { queryClient, setQueryDataSpy } = renderHarness();
      startDrag(queryClient.getQueryData<Column[]>(['columns', 1])![0].cards[0]);
      setQueryDataSpy.mockClear();

      for (let i = 0; i < 30; i += 1) {
        dragOverToColumn(i % 2 === 0 ? 2 : 3);
      }
      expect(setQueryDataSpy).toHaveBeenCalledTimes(0);

      flushAllRaf();
      expect(rafQueue.queue).toHaveLength(0);
      expect(setQueryDataSpy.mock.calls).toHaveLength(1);
      expect(queryClient.getQueryData<Column[]>(['columns', 1])![2].cards.map((c) => c.id)).toContain(10);
    });

    it('skips the cache write when no card order changed (same-column steady hover)', () => {
      const { queryClient, setQueryDataSpy } = renderHarness();
      startDrag(queryClient.getQueryData<Column[]>(['columns', 1])![0].cards[0]);

      dragOverToColumn(2);
      flushAllRaf();
      const cacheAfterMove = queryClient.getQueryData<Column[]>(['columns', 1]);
      setQueryDataSpy.mockClear();

      for (let i = 0; i < 10; i += 1) {
        dragOverToColumn(2);
      }
      flushAllRaf();
      expect(setQueryDataSpy).toHaveBeenCalledTimes(0);
      expect(queryClient.getQueryData(['columns', 1])).toBe(cacheAfterMove);
    });

    it('keeps unchanged card object references across cross-column dragOver writes', () => {
      const { queryClient, setQueryDataSpy } = renderHarness();
      const seeded = queryClient.getQueryData<Column[]>(['columns', 1]);
      startDrag(seeded![0].cards[0]);

      dragOverToColumn(2);
      flushAllRaf();
      const after = queryClient.getQueryData<Column[]>(['columns', 1]);
      expect(after![2]).toBe(seeded![2]);
      expect(after![1].cards.map((c) => c.id)).toEqual([12, 10]);
      expect(after![1].cards[0]).toBe(seeded![1].cards[0]);
      expect(setQueryDataSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    });

    it('commits a column_id-only PATCH when dropping into an empty column after the live hover write', async () => {
      const { queryClient } = renderHarness();
      const seeded = queryClient.getQueryData<Column[]>(['columns', 1])!;
      const cardA = seeded[0].cards[0];
      startDrag(cardA);

      // Live dragOver moves the card into the empty column (col 3).
      dragOverToColumn(3);
      flushAllRaf();
      expect(queryClient.getQueryData<Column[]>(['columns', 1])![2].cards.map((c) => c.id)).toEqual([10]);

      mockMutations.anchorMoveMutateAsync.mockClear();
      await act(async () => {
        dndHandlers.current?.onDragEnd?.({
          operation: {
            source: { ...source(cardA), data: { ...source(cardA).data, index: 0 } },
            target: { id: 'column-3', data: { columnId: 3 } },
          },
          canceled: false,
        });
      });

      // The originally empty target must resolve to an unambiguous append —
      // not a blocked drop — even though the live write made it look occupied.
      expect(mockMutations.anchorMoveMutateAsync).toHaveBeenCalledTimes(1);
      expect(mockMutations.anchorMoveMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ id: 10, data: { column_id: 3 } }),
      );
      expect(toastSpy).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Can't drop here" }));
    });

    it('cancels a pending dragOver frame on dragEnd so no stale write lands after the drop', async () => {
      const { queryClient, setQueryDataSpy } = renderHarness();
      const seeded = queryClient.getQueryData<Column[]>(['columns', 1]);
      startDrag(seeded![0].cards[0]);
      setQueryDataSpy.mockClear();

      dragOverToColumn(3);
      expect(rafQueue.queue).toHaveLength(1);
      await act(async () => {
        dndHandlers.current?.onDragEnd?.({
          operation: {
            source: { ...source(makeCard(10, 1, 0)), data: { ...source(makeCard(10, 1, 0)).data, index: 0 } },
            target: { id: 'column-2', data: { columnId: 2 } },
          },
          canceled: false,
        });
      });
      expect(rafQueue.queue).toHaveLength(0);
      for (const call of setQueryDataSpy.mock.calls) {
        expect(typeof call[1]).toBe('function');
      }
      const after = queryClient.getQueryData<Column[]>(['columns', 1]);
      expect(after![1].cards.map((c) => c.id)).toContain(10);
      expect(after![2].cards.map((c) => c.id)).not.toContain(10);
    });

    it('a cross-column round-trip (A→B→A) then same-column drop reorders the right card and persists', async () => {
      const { queryClient } = renderHarness();
      const seeded = queryClient.getQueryData<Column[]>(['columns', 1]);
      const cardA = seeded![0].cards[0];
      startDrag(cardA);

      dragOverToColumn(2);
      flushAllRaf();
      dragOverToColumn(1);
      flushAllRaf();
      expect(queryClient.getQueryData<Column[]>(['columns', 1])![0].cards.map((c) => c.id)).toEqual([11, 10]);

      mockMutations.anchorMoveMutateAsync.mockClear();
      await act(async () => {
        dndHandlers.current?.onDragEnd?.({
          operation: {
            source: { ...source(cardA), data: { ...source(cardA).data, index: 0 } },
            target: { id: 'card-11', data: { card: seeded![0].cards[1] } },
          },
          canceled: false,
        });
      });
      expect(mockMutations.anchorMoveMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ id: 10, data: { before_card_id: 11 } }),
      );
      expect(queryClient.getQueryData<Column[]>(['columns', 1])![0].cards.map((c) => c.id)).toEqual([10, 11]);
    });

    it('calls event.preventDefault() synchronously for every dragOver so no plugin can relocate React-owned DOM', () => {
      const preventDefault = vi.fn();
      renderHarness();
      startDrag(makeCard(10, 1, 0));
      act(() => {
        dndHandlers.current?.onDragOver?.({
          operation: {
            source: source(makeCard(10, 1, 0)),
            target: { id: 'column-2', data: { columnId: 2 } },
          },
          preventDefault,
        });
      });
      expect(preventDefault).toHaveBeenCalledTimes(1);

      const sameColumnPrevent = vi.fn();
      act(() => {
        dndHandlers.current?.onDragOver?.({
          operation: {
            source: source(makeCard(10, 1, 0)),
            target: { id: 'card-11', data: { card: makeCard(11, 1, 1) } },
          },
          preventDefault: sameColumnPrevent,
        });
      });
      expect(sameColumnPrevent).toHaveBeenCalledTimes(1);
    });

    it('writes live same-column reorders to the canonical cache (no plugin DOM moves)', () => {
      const { queryClient } = renderHarness();
      startDrag(queryClient.getQueryData<Column[]>(['columns', 1])![0].cards[0]);
      act(() => {
        dndHandlers.current?.onDragOver?.({
          operation: {
            source: source(makeCard(10, 1, 0)),
            target: { id: 'card-11', data: { card: makeCard(11, 1, 1) } },
          },
          preventDefault: () => {},
        });
      });
      flushAllRaf();
      expect(queryClient.getQueryData<Column[]>(['columns', 1])![0].cards.map((c) => c.id)).toEqual([11, 10]);
    });

    it('resolves the drop from the last real target when optimistic sorting re-targets the source', async () => {
      const { queryClient } = renderHarness();
      const seeded = queryClient.getQueryData<Column[]>(['columns', 1])!;
      const cardA = seeded[0].cards[0];
      startDrag(cardA);
      dragOverToColumn(2);
      flushAllRaf();
      dragOverToColumn(1);
      flushAllRaf();
      expect(queryClient.getQueryData<Column[]>(['columns', 1])![0].cards.map((c) => c.id)).toEqual([11, 10]);

      // OptimisticSortingPlugin sets target back to the source at drop time.
      act(() => {
        dndHandlers.current?.onDragOver?.({
          operation: {
            source: source(cardA),
            target: { id: 'card-11', data: { card: seeded[0].cards[1] } },
          },
          preventDefault: () => {},
        });
      });
      mockMutations.anchorMoveMutateAsync.mockClear();
      await act(async () => {
        dndHandlers.current?.onDragEnd?.({
          operation: { source: source(cardA), target: source(cardA) },
          canceled: false,
        });
      });
      expect(mockMutations.anchorMoveMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ id: 10, data: { before_card_id: 11 } }),
      );
    });

    it('event.canceled rolls back live dragOver writes without issuing a mutation', async () => {
      const { queryClient, invalidateSpy, seeded } = renderHarness({ observe: true });
      startDrag(seeded[0].cards[0]);
      dragOverToColumn(2);
      flushAllRaf();
      expect(queryClient.getQueryData<Column[]>(['columns', 1])![1].cards.map((c) => c.id)).toContain(10);

      await act(async () => {
        dndHandlers.current?.onDragEnd?.({
          operation: { source: source(seeded[0].cards[0]), target: { id: 'column-2', data: { columnId: 2 } } },
          canceled: true,
        });
      });
      expect(mockMutations.anchorMoveMutateAsync).not.toHaveBeenCalled();
      expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['columns', 1] }));
      await waitFor(() => {
        expect(queryClient.getQueryData<Column[]>(['columns', 1])![0].cards.map((c) => c.id)).toEqual([10, 11]);
        expect(queryClient.getQueryData<Column[]>(['columns', 1])![1].cards.map((c) => c.id)).toEqual([12]);
      });
    });

    it('blocked filtered drops do not mutate and re-announce repeated identical feedback with a nonce', async () => {
      const filters = { search: 'wip' };
      const key = ['columns', 1, filters];
      const { queryClient } = renderHarness({ filters, key, omitCounts: true });
      const seeded = queryClient.getQueryData<Column[]>(key)!;
      startDrag(seeded[0].cards[0]);

      // Container drop with visible cards but no matching_cards => 'unloaded-tail' block.
      const drop = async () => {
        await act(async () => {
          dndHandlers.current?.onDragEnd?.({
            operation: {
              source: { ...source(seeded[0].cards[0]), data: { ...source(seeded[0].cards[0]).data, index: 0 } },
              target: { id: 'column-2', data: { columnId: 2 } },
            },
            canceled: false,
          });
        });
      };
      await drop();
      const first = screen.getByTestId('dnd-blocked-status').textContent;
      expect(first).toContain("Can't drop here while filters are active.");
      expect(toastSpy).toHaveBeenCalledWith({ title: "Can't drop here while filters are active." });
      expect(toastSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
      expect(queryClient.getQueryData<Column[]>(key)).toBe(seeded);
      expect(mockMutations.anchorMoveMutateAsync).not.toHaveBeenCalled();

      await drop();
      const second = screen.getByTestId('dnd-blocked-status').textContent;
      expect(second).toContain("Can't drop here while filters are active.");
      expect(second).not.toBe(first); // zero-width space nonce alternates
      expect(toastSpy).toHaveBeenCalledTimes(2);
      expect(mockMutations.anchorMoveMutateAsync).not.toHaveBeenCalled();
    });

    it('blocks a filtered container drop into a hidden-only target with matching cards but no visible anchors', async () => {
      const filters = { search: 'wip' };
      const key = ['columns', 1, filters];
      const { queryClient } = renderHarness({ filters, key });
      // Target col 2 has 5 hidden cards, 2 of which match the filter but none
      // are loaded: visibleCount === 0 with realMatching > 0 => blocked
      // 'hidden-only-target' (unlike matching_cards === 0, which appends).
      const seeded = queryClient.getQueryData<Column[]>(key)!;
      const custom = [
        seeded[0],
        { ...seeded[1], cards: [], total_cards: 5, matching_cards: 2 },
        seeded[2],
      ] as Column[];
      queryClient.setQueryData<Column[]>(key, custom);
      const stored = queryClient.getQueryData<Column[]>(key)!;
      const cardA = stored[0].cards[0];
      startDrag(cardA);

      await act(async () => {
        dndHandlers.current?.onDragEnd?.({
          operation: {
            source: { ...source(cardA), data: { ...source(cardA).data, index: 0 } },
            target: { id: 'column-2', data: { columnId: 2 } },
          },
          canceled: false,
        });
      });

      expect(screen.getByTestId('dnd-blocked-status').textContent).toContain(
        "Can't drop here while filters are active.",
      );
      expect(toastSpy).toHaveBeenCalledWith({ title: "Can't drop here while filters are active." });
      expect(mockMutations.anchorMoveMutateAsync).not.toHaveBeenCalled();
      expect(queryClient.getQueryData<Column[]>(key)).toBe(stored);
    });
  });

  it('renders with reduced motion preference (1ms drop, no sideEffects)', () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    renderWithProviders(
      <DragDropContext boardId={1}>
        <div>Content</div>
      </DragDropContext>
    );
    expect(screen.getByText('Content')).toBeInTheDocument();
    expect(dragOverlayProps.dropAnimation).toBeDefined();
    expect(dragOverlayProps.dropAnimation!.duration).toBe(1);
    expect(dragOverlayProps.dropAnimation!.easing).toBe('linear');
    expect(dragOverlayProps.dropAnimation).not.toHaveProperty('sideEffects');
  });

  it('disables drag handlers when disabled', () => {
    renderWithProviders(
      <DragDropContext boardId={1} disabled>
        <div>Content</div>
      </DragDropContext>
    );
    expect(screen.getByText('Content')).toBeInTheDocument();
    expect(dndHandlers.current?.onDragStart).toBeUndefined();
    expect(dndHandlers.current?.onDragEnd).toBeUndefined();
    expect(dndHandlers.current?.onDragOver).toBeUndefined();
  });
});

function ColumnNodes({ queryKey }: { queryKey: unknown[] }) {
  const queryClient = useQueryClient();
  useQuery({
    queryKey,
    queryFn: async () => queryClient.getQueryData<Column[]>(queryKey) ?? [],
    staleTime: Infinity,
  });
  const columns = queryClient.getQueryData<Column[]>(queryKey) ?? [];
  return (
    <div data-testid="column-nodes">
      {columns.map((column) => <div key={column.id} data-column-id={column.id} />)}
    </div>
  );
}

describe('column reorder', () => {
  let originalMatchMedia: typeof window.matchMedia;

  const makeColumn = (id: number, position: number, name: string) => ({
    id, name, position, board_id: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    cards: [],
    total_cards: 2,
    matching_cards: 1,
  }) as unknown as Column;

  const makeColumns = () => [
    makeColumn(1, 0, 'Alpha'),
    makeColumn(2, 1, 'Beta'),
    makeColumn(3, 2, 'Gamma'),
  ];

  const source = (column: Column, index: number) => ({
    id: `column-order-${column.id}`,
    type: 'column',
    data: { columnId: column.id },
    sortable: { index, initialIndex: index },
  });

  const renderHarness = (options?: { filters?: { search: string }; key?: unknown[] }) => {
    const key = options?.key ?? ['columns', 1];
    const queryClient = new QueryClient();
    const columns = makeColumns();
    queryClient.setQueryData<Column[]>(key, columns);
    queryClient.setQueryData<Column[]>(['columns', 1], columns);
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const view = (filters?: { search: string }) => (
      <QueryClientProvider client={queryClient}>
        <DragDropContext boardId={1} filters={filters}>
          <button data-testid="test-grip" />
          <ColumnNodes queryKey={key} />
        </DragDropContext>
      </QueryClientProvider>
    );
    const rendered = render(view(options?.filters));
    return {
      queryClient,
      key,
      invalidateSpy,
      columns,
      rerenderWith: (filters?: { search: string }) => rendered.rerender(view(filters)),
    };
  };

  const startDrag = (column: Column, index = 0) => {
    act(() => {
      dndHandlers.current?.onDragStart?.({ operation: { source: source(column, index) } });
    });
  };

  const dragOverTo = (active: Column, targetColumn: Column, targetIndex: number) => {
    act(() => {
      dndHandlers.current?.onDragOver?.({
        operation: {
          source: source(active, 0),
          target: source(targetColumn, targetIndex),
        },
        preventDefault: () => {},
      });
    });
  };

  const flushRaf = () => {
    act(() => {
      const cb = rafQueue.queue.shift();
      if (cb) cb();
    });
  };

  const endDrag = async (
    active: Column,
    targetColumn?: Column,
    canceled = false,
    activatorEvent?: Event,
  ) => {
    await act(async () => {
      await dndHandlers.current?.onDragEnd?.({
        operation: {
          source: source(active, 0),
          target: targetColumn ? source(targetColumn, 0) : undefined,
          activatorEvent,
        },
        canceled,
      });
    });
  };

  const nodeIds = () =>
    Array.from(document.querySelectorAll('[data-testid="column-nodes"] [data-column-id]'))
      .map((node) => Number(node.getAttribute('data-column-id')));

  beforeEach(() => {
    originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    rafQueue.queue = [];
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      rafQueue.queue.push(cb);
      return rafQueue.queue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => { rafQueue.queue = []; });
    dndHandlers.current = null;
    fakeManager.current = null;
    mockMutations.reorderColumnMutateAsync.mockClear();
    mockMutations.anchorMoveMutateAsync.mockClear();
    toastSpy.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalMatchMedia) {
      Object.defineProperty(window, 'matchMedia', { writable: true, value: originalMatchMedia });
    }
  });

  it('posts exactly one PATCH with the final position and keeps the cache-driven order', async () => {
    const { queryClient, key, columns } = renderHarness();
    startDrag(columns[0]);
    dragOverTo(columns[0], columns[2], 2);
    flushRaf();
    await waitFor(() => expect(nodeIds()).toEqual([2, 3, 1]));

    await endDrag(columns[0], columns[2]);
    expect(mockMutations.reorderColumnMutateAsync).toHaveBeenCalledTimes(1);
    expect(mockMutations.reorderColumnMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, position: 2, activeKey: key }),
    );
    expect(mockMutations.anchorMoveMutateAsync).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([2, 3, 1]);
    expect(nodeIds()).toEqual([2, 3, 1]);
  });

  it('does not call the API from dragOver (one PATCH per committed drag)', () => {
    const { queryClient, key } = renderHarness();
    startDrag(queryClient.getQueryData<Column[]>(key)![0]);
    for (let i = 0; i < 10; i += 1) {
      dragOverTo(queryClient.getQueryData<Column[]>(key)![2], queryClient.getQueryData<Column[]>(key)![2], 2);
    }
    flushRaf();
    expect(mockMutations.reorderColumnMutateAsync).not.toHaveBeenCalled();
    expect(mockMutations.anchorMoveMutateAsync).not.toHaveBeenCalled();
  });

  it('skips the PATCH on a no-op drop on its own column', async () => {
    const { queryClient, key, invalidateSpy } = renderHarness();
    const active = queryClient.getQueryData<Column[]>(key)![0];
    startDrag(active);
    await endDrag(active, active);
    expect(mockMutations.reorderColumnMutateAsync).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([1, 2, 3]);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['columns', 1] });
  });

  it('event.canceled restores the drag-start order without a PATCH', async () => {
    const { queryClient, key, invalidateSpy } = renderHarness();
    const columns = queryClient.getQueryData<Column[]>(key)!;
    startDrag(columns[0]);
    dragOverTo(columns[0], columns[2], 2);
    flushRaf();
    await waitFor(() => expect(nodeIds()).toEqual([2, 3, 1]));

    await endDrag(columns[0], columns[2], true);
    expect(mockMutations.reorderColumnMutateAsync).not.toHaveBeenCalled();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['columns', 1] });
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([1, 2, 3]);
    await waitFor(() => expect(nodeIds()).toEqual([1, 2, 3]));
  });

  it('cancel does not replay an unflushed dragOver frame', async () => {
    const { queryClient, key, columns } = renderHarness();
    startDrag(columns[0]);
    dragOverTo(columns[0], columns[2], 2);
    expect(rafQueue.queue).toHaveLength(1);

    await endDrag(columns[0], columns[2], true);
    expect(rafQueue.queue).toHaveLength(0);
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([1, 2, 3]);
  });

  it('treats a drop with no target as a cancel', async () => {
    const { queryClient, key } = renderHarness();
    const columns = queryClient.getQueryData<Column[]>(key)!;
    startDrag(columns[0]);
    dragOverTo(columns[0], columns[2], 2);
    flushRaf();

    await endDrag(columns[0], undefined);
    expect(mockMutations.reorderColumnMutateAsync).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([1, 2, 3]);
  });

  it('restores the true drag-start order when the PATCH fails', async () => {
    mockMutations.reorderColumnMutateAsync.mockRejectedValueOnce(new Error('boom'));
    const { queryClient, key, columns } = renderHarness();
    startDrag(columns[0]);
    dragOverTo(columns[0], columns[2], 2);
    flushRaf();
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([2, 3, 1]);

    await endDrag(columns[0], columns[2]);
    // The hook's onMutate snapshot is already reordered, so the provider must
    // restore the order captured at drag start, not that snapshot.
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([1, 2, 3]);
  });

  it('skips the PATCH after a drag-out-and-back round trip', async () => {
    const { queryClient, key, columns } = renderHarness();
    startDrag(columns[0]);
    dragOverTo(columns[0], columns[2], 2);
    flushRaf();
    dragOverTo(columns[0], columns[1], 1);
    flushRaf();
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([1, 2, 3]);

    await endDrag(columns[0], columns[1]);
    expect(mockMutations.reorderColumnMutateAsync).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([1, 2, 3]);
  });

  it('treats a drop on Add Column as cancel and restores the drag-start order', async () => {
    const { queryClient, key, columns } = renderHarness();
    startDrag(columns[0]);
    dragOverTo(columns[0], columns[2], 2);
    flushRaf();

    await act(async () => {
      await dndHandlers.current?.onDragEnd?.({
        operation: {
          source: source(columns[0], 0),
          target: { id: 'add-column', data: {} },
        },
        canceled: false,
      });
    });
    expect(mockMutations.reorderColumnMutateAsync).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([1, 2, 3]);
  });

  it('rejects a second drag started while the first PATCH is in flight', async () => {
    let resolveRequest!: (value: unknown) => void;
    mockMutations.reorderColumnMutateAsync.mockImplementationOnce(
      () => new Promise((resolve) => { resolveRequest = resolve; }),
    );
    const { queryClient, columns } = renderHarness();
    startDrag(columns[0]);
    dragOverTo(columns[0], columns[2], 2);
    flushRaf();
    const first = endDrag(columns[0], columns[2]);

    startDrag(columns[1]);
    dragOverTo(columns[1], columns[0], 0);
    flushRaf();
    await endDrag(columns[1], columns[0]);

    expect(mockMutations.reorderColumnMutateAsync).toHaveBeenCalledTimes(1);
    resolveRequest({});
    await first;
    expect(new Set(queryClient.getQueryData<Column[]>(['columns', 1])!.map((c) => c.id)).size).toBe(3);
  });

  it('restores focus to the keyboard grip when dnd-kit detaches it', async () => {
    fakeManager.current = {
      dragOperation: {
        source: source(makeColumn(1, 0, 'Alpha'), 0),
        status: { idle: false },
        activatorEvent: new KeyboardEvent('keydown', { key: 'Space' }),
      },
    };
    const { columns } = renderHarness();
    const grip = screen.getByTestId('test-grip');
    grip.focus();
    expect(document.activeElement).toBe(grip);

    await act(async () => {
      dndHandlers.current?.onDragStart?.({
        operation: {
          source: source(columns[0], 0),
          activatorEvent: new KeyboardEvent('keydown', { key: 'Space' }),
        },
      });
    });
    await act(async () => {
      grip.blur();
      grip.dispatchEvent(new FocusEvent('focusout', { relatedTarget: null }));
    });
    expect(document.activeElement).toBe(grip);
  });

  it('never leaves duplicate column nodes after settle (no ghost DOM)', async () => {
    const { queryClient, key, columns } = renderHarness();
    startDrag(columns[0]);
    dragOverTo(columns[0], columns[2], 2);
    flushRaf();
    await endDrag(columns[0], columns[2]);
    expect(document.querySelectorAll('[data-column-id]')).toHaveLength(3);
    expect(new Set(nodeIds()).size).toBe(3);
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([2, 3, 1]);
  });

  it('renders exactly one compact column preview during a column drag and none after drop', async () => {
    const { queryClient, key, columns } = renderHarness();
    startDrag(columns[0]);
    const preview = screen.getByTestId('column-drag-preview');
    expect(preview).toHaveTextContent('Alpha');
    expect(preview).toHaveTextContent('·2');
    expect(screen.getAllByTestId('drag-overlay')).toHaveLength(1);

    await endDrag(columns[0], columns[2]);
    expect(screen.queryByTestId('column-drag-preview')).not.toBeInTheDocument();
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([2, 3, 1]);
  });

  it('uses the filters captured at drag start even when filters change mid-drag', async () => {
    const filters = { search: 'foo' };
    const key = ['columns', 1, filters];
    const { queryClient, rerenderWith } = renderHarness({ filters, key });
    const columns = queryClient.getQueryData<Column[]>(key)!;
    startDrag(columns[0]);
    // Change the live filters AFTER the drag started: every cache read/write
    // must still target the key captured in handleDragStart.
    rerenderWith({ search: 'bar' });
    dragOverTo(columns[0], columns[2], 2);
    flushRaf();
    await endDrag(columns[0], columns[2]);
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([2, 3, 1]);
    expect(queryClient.getQueryData<Column[]>(['columns', 1])!.map((c) => c.id)).toEqual([1, 2, 3]);
    expect(mockMutations.reorderColumnMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ activeKey: key }),
    );
  });

  it('moves columns with ArrowLeft/ArrowRight and announces each step, ignoring up/down', async () => {
    const manager = {
      dragOperation: {
        source: source(makeColumn(1, 0, 'Alpha'), 0),
        status: { idle: false },
        activatorEvent: new KeyboardEvent('keydown', { key: 'Space' }),
      },
    };
    fakeManager.current = manager;
    const { queryClient, key, columns } = renderHarness();
    startDrag(columns[0]);

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    });
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([1, 2, 3]);

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    });
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([2, 1, 3]);
    expect(screen.getByTestId('dnd-keyboard-status')).toHaveTextContent(
      'Column Alpha moved to position 2 of 3',
    );

    // dnd-kit reports the SOURCE as target for keyboard drops (no dragOver).
    await endDrag(columns[0], columns[0], false, new KeyboardEvent('keydown', { key: 'Space' }));
    expect(mockMutations.reorderColumnMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, position: 1 }),
    );
  });

  it('Escape cancel keeps the drag-start order and posts no PATCH', async () => {
    const manager = {
      dragOperation: {
        source: source(makeColumn(1, 0, 'Alpha'), 0),
        status: { idle: false },
        activatorEvent: new KeyboardEvent('keydown', { key: 'Space' }),
      },
    };
    fakeManager.current = manager;
    const { queryClient, key, columns } = renderHarness();
    startDrag(columns[0]);
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    });
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([2, 1, 3]);

    await endDrag(columns[0], columns[0], true);
    expect(mockMutations.reorderColumnMutateAsync).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<Column[]>(key)!.map((c) => c.id)).toEqual([1, 2, 3]);
  });
});
