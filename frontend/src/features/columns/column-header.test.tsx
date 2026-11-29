import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ColumnHeader } from './column-header';
import type { Column } from './use-columns';

const mocks = vi.hoisted(() => ({
  updateMutateAsync: vi.fn(),
  deleteMutateAsync: vi.fn(),
  sortMutateAsync: vi.fn(),
  moveMutateAsync: vi.fn(),
  showError: vi.fn(),
  showSuccess: vi.fn(),
  breakpoint: 'desktop',
}));

vi.mock('./use-columns', () => ({
  useUpdateColumn: () => ({ mutateAsync: mocks.updateMutateAsync }),
  useDeleteColumn: () => ({ mutateAsync: mocks.deleteMutateAsync, isPending: false }),
  useSortCards: () => ({ mutateAsync: mocks.sortMutateAsync }),
  useMoveAllCards: () => ({ mutateAsync: mocks.moveMutateAsync }),
}));

vi.mock('@/lib/toast-helpers', () => ({
  useToastHelpers: () => ({ showSuccess: mocks.showSuccess, showError: mocks.showError }),
}));

vi.mock('@/hooks/use-breakpoint', () => ({
  useBreakpoint: () => mocks.breakpoint,
}));

const makeColumn = (overrides: Partial<Column> = {}): Column => ({
  id: 7,
  name: 'Pending',
  position: 0,
  board_id: 1,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  cards: [],
  total_cards: 2,
  matching_cards: 1,
  ...overrides,
});

// The embed carries at most 10 cards, so counts must never be derived from
// `cards.length`. These fixtures deliberately disagree with the server totals.
const embeddedCards = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: i + 1 })) as unknown as Column['cards'];

describe('ColumnHeader count', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.breakpoint = 'desktop';
    mocks.moveMutateAsync.mockResolvedValue({ data: { moved_count: 1 } });
  });

  it('renders total_cards when filterActive is false', () => {
    render(<ColumnHeader column={makeColumn({ total_cards: 1234, matching_cards: 3, cards: embeddedCards(1) })} />);
    const badge = screen.getByTestId('column-card-count');
    expect(badge.querySelector('[aria-hidden="true"]')).toHaveTextContent('1,234');
    expect(badge).not.toHaveTextContent('·');
    expect(screen.getByText('1234 cards')).toHaveClass('sr-only');
    expect(screen.queryByText('3 matching cards')).not.toBeInTheDocument();
  });

  it('renders matching_cards when filterActive even when cards.length differs', () => {
    render(<ColumnHeader column={makeColumn({ total_cards: 9, matching_cards: 3, cards: embeddedCards(1) })} filterActive />);
    const badge = screen.getByTestId('column-card-count');
    expect(badge.querySelector('[aria-hidden="true"]')).toHaveTextContent('3');
    expect(badge).not.toHaveTextContent('·');
    expect(badge).not.toHaveTextContent('9');
    expect(screen.getByText('3 matching cards')).toHaveClass('sr-only');
  });

  it('omits the count badge when the authoritative count is 0 but embedded cards exist', () => {
    render(<ColumnHeader column={makeColumn({ total_cards: 0, matching_cards: 0, cards: embeddedCards(2) })} />);
    expect(screen.queryByTestId('column-card-count')).not.toBeInTheDocument();
    expect(screen.queryByText('0 cards')).not.toBeInTheDocument();
  });

  it('announces "0 matching cards" under filters even though the badge is hidden', () => {
    render(<ColumnHeader column={makeColumn({ total_cards: 4, matching_cards: 0, cards: embeddedCards(2) })} filterActive />);
    expect(screen.queryByTestId('column-card-count')).not.toBeInTheDocument();
    expect(screen.getByText('0 matching cards')).toHaveClass('sr-only');
  });

  it('announces "2 matching cards" under filters and "2 cards" otherwise', () => {
    const { rerender } = render(<ColumnHeader column={makeColumn({ total_cards: 2, matching_cards: 2 })} />);
    expect(screen.getByText('2 cards')).toHaveClass('sr-only');
    rerender(<ColumnHeader column={makeColumn({ total_cards: 2, matching_cards: 2 })} filterActive />);
    expect(screen.getByText('2 matching cards')).toHaveClass('sr-only');
  });

  it("keeps the name button's accessible name as the column name", () => {
    render(<ColumnHeader column={makeColumn({ name: 'Pending', total_cards: 2, matching_cards: 1 })} />);
    const nameButton = screen.getByRole('button', { name: 'Pending', exact: true });
    expect(nameButton).toHaveTextContent('Pending');
    expect(nameButton).not.toHaveTextContent('2');
    expect(nameButton.className).toContain('truncate');
  });

  it('truncates a 255-character name without pushing the badge out', () => {
    const longName = 'X'.repeat(255);
    render(<ColumnHeader column={makeColumn({ name: longName })} />);
    expect(screen.getByRole('button', { name: longName, exact: true }).className).toContain('truncate');
    expect(screen.getByTestId('column-card-count').className).toContain('shrink-0');
    expect(screen.getByTestId('column-card-count')).toBeVisible();
  });

  it('places the count badge after the name and before the menu in DOM order', () => {
    render(<ColumnHeader column={makeColumn()} />);
    const nameButton = screen.getByRole('button', { name: 'Pending', exact: true });
    const badge = screen.getByTestId('column-card-count');
    expect(nameButton.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('ColumnHeader grip', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders a labelled grip handle wired to handleRef', () => {
    const handleRef = vi.fn();
    render(<ColumnHeader column={makeColumn()} handleRef={handleRef} />);
    const grip = screen.getByTestId('column-drag-handle');
    expect(grip).toHaveAttribute('aria-label', 'Reorder Pending column');
    expect(grip).toHaveAttribute('title', 'Drag to reorder column');
    expect(grip.className).toContain('touch-none');
    expect(grip.className).toContain('cursor-grab');
    expect(handleRef).toHaveBeenCalledWith(grip);
  });

  it('uses cursor-grabbing while dragging', () => {
    render(<ColumnHeader column={makeColumn()} handleRef={vi.fn()} isDragging />);
    expect(screen.getByTestId('column-drag-handle').className).toContain('cursor-grabbing');
  });

  it('hides the grip when reordering is not available (single column)', () => {
    render(<ColumnHeader column={makeColumn()} canReorder={false} />);
    expect(screen.queryByTestId('column-drag-handle')).not.toBeInTheDocument();
  });

  it('keeps rename and the menu as ordinary click targets', () => {
    render(<ColumnHeader column={makeColumn()} handleRef={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pending', exact: true }));
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Column actions' }));
    expect(screen.getByText('Rename')).toBeInTheDocument();
  });

  it('renames through inline edit', async () => {
    render(<ColumnHeader column={makeColumn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pending', exact: true }));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Done' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => {
      expect(mocks.updateMutateAsync).toHaveBeenCalledWith({ id: 7, data: { name: 'Done' } });
    });
  });

  it('sorts cards through the menu submenu', async () => {
    render(<ColumnHeader column={makeColumn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Column actions' }));
    fireEvent.click(screen.getByRole('button', { name: /Sort by Date/ }));
    fireEvent.click(screen.getByRole('button', { name: /Ascending/ }));
    await waitFor(() => {
      expect(mocks.sortMutateAsync).toHaveBeenCalledWith({ columnId: 7, order: 'asc' });
    });
  });

  it('moves all cards through the menu submenu', async () => {
    render(<ColumnHeader column={makeColumn()} moveTargets={[{ id: 8, name: 'Done' }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Column actions' }));
    fireEvent.click(screen.getByRole('button', { name: /Move All Cards/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(mocks.moveMutateAsync).toHaveBeenCalledWith({ sourceColumnId: 7, targetColumnId: 8 });
    });
  });

  it('deletes through the confirmation dialog', async () => {
    const onDeleted = vi.fn();
    render(<ColumnHeader column={makeColumn()} onDeleted={onDeleted} />);
    fireEvent.click(screen.getByRole('button', { name: 'Column actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(mocks.deleteMutateAsync).toHaveBeenCalledWith(7);
      expect(onDeleted).toHaveBeenCalled();
    });
  });
});
