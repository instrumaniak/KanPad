import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Column } from './column';
import type { Column as ColumnType } from './use-columns';

vi.mock('./column-card-list', () => ({
  ColumnCardList: ({ cards, newCardId }: { cards: unknown[]; newCardId?: number }) => (
    <div data-testid="card-list" data-new-card-id={newCardId} data-card-count={cards.length}>
      {cards.length > 0 ? `${cards.length} card(s)` : 'No cards'}
    </div>
  ),
}));

vi.mock('./column-header', () => ({
  ColumnHeader: ({ column: col, canReorder, handleRef }: {
    column: ColumnType;
    canReorder?: boolean;
    handleRef?: (element: Element | null) => void;
  }) => (
    <div
      data-testid="column-header"
      data-can-reorder={String(canReorder)}
      data-has-handle={String(!!handleRef)}
    >
      {col.name}
    </div>
  ),
}));

const sortableInput = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock('@dnd-kit/react/sortable', () => ({
  useSortable: (input: Record<string, unknown>) => {
    sortableInput.current = input;
    return { ref: vi.fn(), handleRef: vi.fn(), isDragging: false };
  },
}));

const droppableState = vi.hoisted(() => ({ isDropTarget: false }));

vi.mock('./column-droppable', () => ({
  ColumnDroppable: ({
    columnId,
    children,
  }: {
    columnId: number;
    children: (props: { isDropTarget: boolean }) => React.ReactNode;
  }) => (
    <div data-testid="column-droppable" data-column-id={columnId}>
      {children({ isDropTarget: droppableState.isDropTarget })}
    </div>
  ),
}));

vi.mock('../cards/add-card-input', () => ({
  AddCardInput: ({
    columnId,
    nextColumnId,
    onCardCreated,
  }: {
    columnId: number;
    nextColumnId?: number;
    onCardCreated?: (card: { id: number; title: string; column_id: number; position: number; description: null; due_date: null; created_at: string; updated_at: string }) => void;
  }) => (
    <div data-testid="add-card-input" data-column-id={columnId} data-next-column-id={nextColumnId}>
      <button
        onClick={() =>
          onCardCreated?.({
            id: 999,
            title: 'New Card',
            column_id: columnId,
            position: 0,
            description: null,
            due_date: null,
            created_at: '2024-01-01',
            updated_at: '2024-01-01',
          })
        }
      >
        Simulate Create
      </button>
    </div>
  ),
}));

const baseCard = {
  id: 1,
  title: 'Task 1',
  column_id: 1,
  position: 0,
  description: null,
  due_date: null,
  created_at: '2024-01-01',
  updated_at: '2024-01-01',
};

const baseColumn: ColumnType = {
  id: 1,
  name: 'To Do',
  position: 0,
  board_id: 1,
  cards: [baseCard],
  created_at: '2024-01-01',
  updated_at: '2024-01-01',
};

describe('Column', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    droppableState.isDropTarget = false;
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
  });

  it('renders column header with name', () => {
    render(<Column column={baseColumn} />);
    expect(screen.getByTestId('column-header')).toHaveTextContent('To Do');
  });

  it('registers a column sortable with a namespaced id and collision separation', () => {
    render(<Column column={baseColumn} index={1} />);
    expect(sortableInput.current).toMatchObject({
      id: 'column-order-1',
      index: 1,
      type: 'column',
      accept: 'column',
      data: { columnId: 1 },
    });
    expect(sortableInput.current!.plugins).toEqual([]);
    expect(sortableInput.current).not.toHaveProperty('collisionDetector');
    expect(sortableInput.current!.transition).toEqual({
      duration: 250,
      easing: 'cubic-bezier(0.25, 1, 0.5, 1)',
    });
  });

  it('drops the column sortable transition for reduced-motion users', () => {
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
    render(<Column column={baseColumn} index={0} />);
    expect(sortableInput.current!.transition).toBeNull();
  });

  it('only wires the drag handle when reordering is available', () => {
    const { rerender } = render(<Column column={baseColumn} index={0} canReorder={false} />);
    expect(screen.getByTestId('column-header')).toHaveAttribute('data-can-reorder', 'false');
    expect(screen.getByTestId('column-header')).toHaveAttribute('data-has-handle', 'false');
    rerender(<Column column={baseColumn} index={0} canReorder />);
    expect(screen.getByTestId('column-header')).toHaveAttribute('data-can-reorder', 'true');
    expect(screen.getByTestId('column-header')).toHaveAttribute('data-has-handle', 'true');
  });

  it('renders card list with cards', () => {
    render(<Column column={baseColumn} />);
    const cardList = screen.getByTestId('card-list');
    expect(cardList).toHaveAttribute('data-card-count', '1');
    expect(screen.getByText('1 card(s)')).toBeInTheDocument();
  });

  it('renders add card input', () => {
    render(<Column column={baseColumn} />);
    const input = screen.getByTestId('add-card-input');
    expect(input).toHaveAttribute('data-column-id', '1');
  });

  it('renders add card input inside the droppable drop zone, after the scroller', () => {
    render(<Column column={baseColumn} />);
    const zone = screen.getByTestId('column-droppable');
    const input = screen.getByTestId('add-card-input');
    expect(zone.contains(input)).toBe(true);
    // DOM order (keyboard focus order) stays: scroller first, footer last.
    expect(zone.firstElementChild).not.toBe(input.parentElement);
    expect(zone.lastElementChild?.contains(input)).toBe(true);
  });

  it('keeps the teal highlight when isDropTarget is true (isOver rename)', () => {
    droppableState.isDropTarget = true;
    render(<Column column={baseColumn} />);
    const wrapper = screen.getByTestId('column-droppable').firstElementChild as HTMLElement;
    expect(wrapper.className).toContain('bg-teal-500/10');
  });

  it('keeps the card scroller content-sized (no flex-1) so the footer rides the content bottom', () => {
    // jsdom has no layout — the mechanism the browser geometry e2e relies on is
    // that the scroller must NOT flex-grow: it takes content height (shrinking
    // when the column overflows) so "+ Add a card" sits at the bottom of the
    // *visible content*, not pinned to the column's full height.
    render(<Column column={baseColumn} />);
    const zone = screen.getByTestId('column-droppable');
    const scroller = zone.firstElementChild as HTMLElement;
    expect(scroller).not.toBeNull();
    expect(scroller.className.split(/\s+/)).not.toContain('flex-1');
  });

  it('passes nextColumnId when next column exists', () => {
    render(<Column column={baseColumn} nextColumnId={2} />);
    expect(screen.getByTestId('add-card-input')).toHaveAttribute('data-next-column-id', '2');
  });

  it('does not pass nextColumnId when no next column exists', () => {
    render(<Column column={baseColumn} />);
    expect(screen.getByTestId('add-card-input')).not.toHaveAttribute('data-next-column-id');
  });

  it('handles card created callback and sets newCardId state', async () => {
    render(<Column column={baseColumn} />);
    const cardList = screen.getByTestId('card-list');
    expect(cardList).not.toHaveAttribute('data-new-card-id');

    fireEvent.click(screen.getByText('Simulate Create'));
    await waitFor(() => {
      expect(screen.getByTestId('card-list')).toHaveAttribute('data-new-card-id', '999');
    });
  });
});
