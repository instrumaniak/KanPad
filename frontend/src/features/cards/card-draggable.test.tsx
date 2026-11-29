import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CardDraggable } from './card-draggable';

const mockUseSortable = vi.fn();

vi.mock('@dnd-kit/react/sortable', () => ({
  useSortable: (...args: unknown[]) => mockUseSortable(...args),
}));

const mockCard = {
  id: 1,
  title: 'Test Card',
  column_id: 1,
  position: 0,
  description: null,
  due_date: null,
  created_at: '2024-01-01',
  updated_at: '2024-01-01',
};

const makeSortableResult = (overrides: Record<string, unknown> = {}) => ({
  ref: vi.fn(),
  handleRef: vi.fn(),
  isDragging: false,
  isDropping: false,
  ...overrides,
});

describe('CardDraggable', () => {
  beforeEach(() => {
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
    vi.clearAllMocks();
    mockUseSortable.mockReturnValue(makeSortableResult());
  });

  it('renders children via render prop function', () => {
    render(
      <CardDraggable card={mockCard} index={0}>
        {() => <div data-testid="child">Content</div>}
      </CardDraggable>,
    );
    expect(screen.getByTestId('child')).toHaveTextContent('Content');
  });

  it('passes modern ref/handleRef/isDragging/isDropping to the render prop (no legacy transform/listeners)', () => {
    const renderSpy = vi.fn().mockReturnValue(<div data-testid="child" />);
    render(
      <CardDraggable card={mockCard} index={0}>
        {renderSpy}
      </CardDraggable>,
    );
    const props = renderSpy.mock.calls[0][0];
    expect(props).toEqual(expect.objectContaining({
      isDragging: false,
      isDropping: false,
      ref: expect.any(Function),
      handleRef: expect.any(Function),
    }));
    expect(props).not.toHaveProperty('transform');
    expect(props).not.toHaveProperty('attributes');
    expect(props).not.toHaveProperty('listeners');
    expect(props).not.toHaveProperty('setNodeRef');
  });

  it('passes card data, index, group and accept to modern useSortable', () => {
    render(
      <CardDraggable card={mockCard} index={2}>
        {() => <div data-testid="child" />}
      </CardDraggable>,
    );
    expect(mockUseSortable).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'card-1',
        index: 2,
        disabled: false,
        type: 'card',
        accept: 'card',
        group: 1,
        data: expect.objectContaining({
          cardId: 1,
          card: mockCard,
          index: 2,
          sourceColumnId: 1,
        }),
      }),
    );
  });

  it('attaches both ref and handleRef to the wrapper so KeyboardSensor activates there', () => {
    const ref = vi.fn();
    const handleRef = vi.fn();
    mockUseSortable.mockReturnValueOnce(makeSortableResult({ ref, handleRef }));
    render(
      <CardDraggable card={mockCard} index={0}>
        {() => <div data-testid="child" />}
      </CardDraggable>,
    );
    const wrapper = screen.getByTestId('child').parentElement!;
    expect(ref).toHaveBeenCalledWith(wrapper);
    expect(handleRef).toHaveBeenCalledWith(wrapper);
  });

  it('disables the sortable when drag is disabled by context/prop', () => {
    render(
      <CardDraggable card={mockCard} index={0} isDragDisabled>
        {() => <div data-testid="child" />}
      </CardDraggable>,
    );
    expect(mockUseSortable.mock.calls[0][0].disabled).toBe(true);
    const wrapper = screen.getByTestId('child').parentElement!;
    expect(wrapper.style.cursor).toBe('default');
  });

  it('shows dragging styles when isDragging is true', () => {
    mockUseSortable.mockReturnValue(makeSortableResult({ isDragging: true }));
    render(
      <CardDraggable card={mockCard} index={0}>
        {({ isDragging }) => <div data-testid="child" data-is-dragging={isDragging} />}
      </CardDraggable>,
    );
    expect(screen.getByTestId('child')).toHaveAttribute('data-is-dragging', 'true');
    const wrapper = screen.getByTestId('child').parentElement!;
    expect(wrapper.style.opacity).toBe('0.5');
    expect(wrapper.style.cursor).toBe('grabbing');
    expect(wrapper.style.boxShadow).toContain('0px 10px 20px');
  });

  it('keeps source opacity 0.5 during the drop animation (isDropping)', () => {
    mockUseSortable.mockReturnValue(makeSortableResult({ isDropping: true }));
    render(
      <CardDraggable card={mockCard} index={0}>
        {() => <div data-testid="child" />}
      </CardDraggable>,
    );
    expect(screen.getByTestId('child').parentElement!.style.opacity).toBe('0.5');
  });

  it('shows default pointer cursor when not dragging, not hovered, and not disabled', () => {
    render(
      <CardDraggable card={mockCard} index={0}>
        {() => <div data-testid="child" />}
      </CardDraggable>,
    );
    expect(screen.getByTestId('child').parentElement!.style.cursor).toBe('pointer');
  });

  it('shows grab cursor on hover when not dragging', () => {
    render(
      <CardDraggable card={mockCard} index={0}>
        {() => <div data-testid="child" />}
      </CardDraggable>,
    );
    const wrapper = screen.getByTestId('child').parentElement!;
    fireEvent.mouseEnter(wrapper);
    expect(wrapper.style.cursor).toBe('grab');
    fireEvent.mouseLeave(wrapper);
    expect(wrapper.style.cursor).toBe('pointer');
  });

  it('uses a 250ms index transition normally and null under reduced motion', () => {
    render(
      <CardDraggable card={mockCard} index={0}>
        {() => <div data-testid="child" />}
      </CardDraggable>,
    );
    expect(mockUseSortable.mock.calls[0][0].transition).toEqual({
      duration: 250,
      easing: 'cubic-bezier(0.25, 1, 0.5, 1)',
    });
    expect(mockUseSortable.mock.calls[0][0]).not.toHaveProperty('sideEffects');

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
    mockUseSortable.mockClear();
    render(
      <CardDraggable card={mockCard} index={0}>
        {() => <div data-testid="child-2" />}
      </CardDraggable>,
    );
    expect(mockUseSortable.mock.calls[0][0].transition).toBeNull();
  });

  it('disables per-entity sorting plugins so React-owned nodes are never relocated', () => {
    render(
      <CardDraggable card={mockCard} index={0}>
        {() => <div data-testid="child" />}
      </CardDraggable>,
    );
    // Reordering lives in the React Query cache; OptimisticSortingPlugin's
    // insertAdjacentElement would leave ghost DOM nodes after a refetch.
    expect(mockUseSortable.mock.calls[0][0].plugins).toEqual([]);
  });
});
