import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import type { Card } from './use-cards';
import type { Column } from '../columns/columns.api';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { DragDropContext } from './drag-drop-context';
import React from 'react';
import type { DropAnimation } from '@dnd-kit/dom';
import { KeyboardSensor, PointerSensor, PointerActivationConstraints } from '@dnd-kit/dom';

const mockMutations = vi.hoisted(() => ({
  anchorMoveMutateAsync: vi.fn().mockResolvedValue({}),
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

    const makeColumn = (id: number, position: number, cards: Card[]): Column => ({
      id,
      name: `Col ${id}`,
      position,
      board_id: 1,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      cards,
    });

    const seedColumns = (queryClient: QueryClient, key: unknown[] = ['columns', 1]) => {
      const cardA = makeCard(10, 1, 0);
      const cardB = makeCard(11, 1, 1);
      const cardC = makeCard(12, 2, 0);
      queryClient.setQueryData<Column[]>(key, [
        makeColumn(1, 0, [cardA, cardB]),
        makeColumn(2, 1, [cardC]),
        makeColumn(3, 2, []),
      ]);
      return { cardA, cardB, cardC };
    };

    const renderHarness = (options?: { filters?: { search: string }; key?: unknown[]; observe?: boolean }) => {
      const queryClient = new QueryClient();
      const key = options?.key ?? ['columns', 1];
      seedColumns(queryClient, key);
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
      const { queryClient } = renderHarness({ filters, key });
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
