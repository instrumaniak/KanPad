import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DragDropProvider, DragOverlay } from '@dnd-kit/react';
import { CardDraggable } from './card-draggable';
import { DragDropContext } from './drag-drop-context';
import type { Card } from './use-cards';
import type { Column } from '../columns/columns.api';
import { useDragDisabled } from './drag-disabled-context';

vi.mock('./use-cards', async () => {
  const actual = await vi.importActual<typeof import('./use-cards')>('./use-cards');
  return { ...actual, useAnchorMoveCard: () => ({ mutateAsync: vi.fn().mockResolvedValue({}) }) };
});
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

const card: Card = {
  id: 42,
  title: 'Spike card',
  column_id: 1,
  position: 0,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

function Spike() {
  const disabled = useDragDisabled();
  return (
    <div>
      <CardDraggable card={card} index={0} isDragDisabled={disabled}>
        {({ isDragging }) => (
          <div data-testid="card-face" role="button" tabIndex={0} data-dragging={isDragging}>
            {card.title}
          </div>
        )}
      </CardDraggable>
      <DragOverlay dropAnimation={null}>
        <div data-testid="overlay-content">preview</div>
      </DragOverlay>
    </div>
  );
}

function PanelSpike({ onActivate }: { onActivate: () => void }) {
  return (
    <DragDropProvider>
      <CardDraggable card={card} index={0}>
        {() => (
          <div
            data-testid="panel-face"
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onActivate();
              }
            }}
          >
            {card.title}
          </div>
        )}
      </CardDraggable>
      <DragOverlay dropAnimation={null}><div>preview</div></DragOverlay>
    </DragDropProvider>
  );
}

describe('real dnd-kit provider integration (overlay/feedback spike)', () => {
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
  });

  it('exposes the wrapper as a keyboard activator with modern ARIA defaults', async () => {
    render(<DragDropProvider><Spike /></DragDropProvider>);
    const wrapper = screen.getByTestId('card-face').parentElement!;
    await waitFor(() => expect(wrapper).toHaveAttribute('aria-roledescription', 'draggable'));
    expect(wrapper).toHaveAttribute('role', 'button');
    expect(wrapper).toHaveAttribute('tabindex', '0');
    expect(wrapper).toHaveAttribute('aria-disabled', 'false');
  });

  it('renders exactly one overlay that becomes visible on keyboard drag start and hides after cancel', async () => {
    render(<DragDropProvider><Spike /></DragDropProvider>);
    const wrapper = screen.getByTestId('card-face').parentElement!;
    await waitFor(() => expect(wrapper).toHaveAttribute('aria-roledescription', 'draggable'));

    expect(document.querySelectorAll('[data-dnd-overlay]')).toHaveLength(1);
    const overlay = document.querySelector('[data-dnd-overlay]') as HTMLElement;
    // 0.5.3 CSS hides `[data-dnd-overlay]:not([data-dnd-dragging])`.
    // Keeping the default feedback ('default') makes Feedback set the
    // data-dnd-dragging attribute on the overlay; 'none' would leave it hidden.
    expect(overlay).not.toHaveAttribute('data-dnd-dragging');

    act(() => {
      fireEvent.keyDown(wrapper, { key: ' ', code: 'Space' });
    });
    await waitFor(() => expect(overlay).toHaveAttribute('data-dnd-dragging', 'true'));
    expect(screen.getByTestId('overlay-content')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-dnd-overlay]')).toHaveLength(1);

    act(() => {
      fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    });
    await waitFor(() => expect(overlay).not.toHaveAttribute('data-dnd-dragging'));
  });

  it('does not apply legacy transform/transition inline styles to the source wrapper', () => {
    render(<DragDropProvider><Spike /></DragDropProvider>);
    const wrapper = screen.getByTestId('card-face').parentElement! as HTMLElement;
    expect(wrapper.style.transform).toBe('');
    expect(wrapper.style.transition).toBe('');
  });

  it('Enter/Space on the inner card face reach the panel handler without starting a drag', () => {
    const onActivate = vi.fn();
    render(<PanelSpike onActivate={onActivate} />);
    const face = screen.getByTestId('panel-face');
    fireEvent.keyDown(face, { key: 'Enter' });
    fireEvent.keyDown(face, { key: ' ' });
    expect(onActivate).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-dnd-overlay]')).not.toHaveAttribute('data-dnd-dragging');
  });
});

describe('keyboard sort controller (real provider + cache)', () => {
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
  });

  it('moves the card one row per ArrowDown and announces it', async () => {
    const queryClient = new QueryClient();
    const cards: Card[] = [1, 2, 3].map((id) => ({
      id, title: `Card ${id}`, column_id: 1, position: id - 1,
      created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
    }));
    const columns: Column[] = [{
      id: 1, name: 'Todo', position: 0, board_id: 1,
      created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', cards,
    }];
    queryClient.setQueryData<Column[]>(['columns', 1], columns);

    render(
      <QueryClientProvider client={queryClient}>
        <DragDropContext boardId={1}>
          <CardDraggable card={cards[0]} index={0}>
            {() => <div data-testid="kb-face">{cards[0].title}</div>}
          </CardDraggable>
        </DragDropContext>
      </QueryClientProvider>,
    );
    const wrapper = screen.getByTestId('kb-face').parentElement!;
    await waitFor(() => expect(wrapper).toHaveAttribute('aria-roledescription', 'draggable'));
    act(() => { fireEvent.keyDown(wrapper, { key: ' ', code: 'Space' }); });
    await waitFor(() => expect(document.querySelector('[data-dnd-overlay]')).toHaveAttribute('data-dnd-dragging', 'true'));
    act(() => { fireEvent.keyDown(document, { key: 'ArrowDown', code: 'ArrowDown' }); });
    await waitFor(() => {
      expect(queryClient.getQueryData<Column[]>(['columns', 1])![0].cards.map((c) => c.id)).toEqual([2, 1, 3]);
    });
    expect(screen.getByTestId('dnd-keyboard-status')).toHaveTextContent('Card 1 moved to position 2 of Todo');
  });
});
