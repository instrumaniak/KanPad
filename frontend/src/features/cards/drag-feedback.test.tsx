import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CardDraggable } from './card-draggable';
import { DragDropContext } from './drag-drop-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Card } from './use-cards';

const mockSortableState = {
  isDragging: false,
  isDropping: false,
};

vi.mock('@dnd-kit/react/sortable', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/react/sortable')>();
  return {
    ...actual,
    useSortable: vi.fn(() => ({
      ref: vi.fn(),
      handleRef: vi.fn(),
      isDragging: mockSortableState.isDragging,
      isDropping: mockSortableState.isDropping,
    })),
  };
});

vi.mock('./use-cards', () => ({
  useAnchorMoveCard: () => ({ mutateAsync: vi.fn().mockResolvedValue({}) }),
}));

vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const mockCard: Card = {
  id: 1,
  title: 'Feedback Test Card',
  column_id: 1,
  position: 0,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const renderWithProviders = (component: React.ReactElement) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      {component}
    </QueryClientProvider>
  );
};

describe('UI Feedback', () => {
  beforeEach(() => {
    mockSortableState.isDragging = false;
    mockSortableState.isDropping = false;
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

  describe('CardDraggable Feedback', () => {
    it('sets opacity to 0.5 when dragging', () => {
      mockSortableState.isDragging = true;

      render(
        <CardDraggable card={mockCard} index={0}>
          {() => <div>Card Content</div>}
        </CardDraggable>
      );

      expect(screen.getByText('Card Content').parentElement).toHaveStyle({ opacity: '0.5' });
    });

    it('has normal opacity when not dragging', () => {
      render(
        <CardDraggable card={mockCard} index={0}>
          {() => <div>Card Content</div>}
        </CardDraggable>
      );

      expect(screen.getByText('Card Content').parentElement).toHaveStyle('opacity: 1');
    });
  });

  describe('DragOverlay Feedback', () => {
    it('renders exactly one overlay host inside the provider', () => {
      renderWithProviders(
        <DragDropContext boardId={1}>
          <div>Content</div>
        </DragDropContext>
      );
      expect(screen.getByText('Content')).toBeInTheDocument();
      expect(document.querySelectorAll('[data-dnd-overlay]')).toHaveLength(1);
    });
  });
});
