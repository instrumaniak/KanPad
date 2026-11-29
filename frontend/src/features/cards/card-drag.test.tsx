import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Card } from './card';

const handleState = vi.hoisted(() => ({
  target: null as Element | null,
}));

vi.mock('./use-cards', () => ({
  useUpdateCard: () => ({ mutate: vi.fn(), mutateAsync: Promise.resolve({}) }),
  useDeleteCard: () => ({ mutate: vi.fn(), mutateAsync: Promise.resolve({}) }),
  useCreateCard: () => ({ mutate: vi.fn(), mutateAsync: Promise.resolve({}) }),
  useCard: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }),
}));

vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('./card-detail-panel', () => ({
  CardDetailPanel: ({ open }: { open: boolean }) => (
    <div data-testid="detail-panel" data-open={open} />
  ),
}));

vi.mock('./card-draggable', () => ({
  CardDraggable: ({
    children,
  }: {
    children: (props: {
      isDragging: boolean;
      isDropping: boolean;
      ref: (node: Element | null) => void;
      handleRef: (node: Element | null) => void;
    }) => React.ReactNode;
  }) => {
    const ref = (node: Element | null) => { if (node) handleState.target = node; };
    return (
      <div data-testid="sortable-wrapper" ref={ref}>
        {children({ isDragging: false, isDropping: false, ref, handleRef: ref })}
      </div>
    );
  },
}));

vi.mock('./drag-drop-context', () => ({
  DragDropContext: ({ children }: { children: React.ReactNode }) => children,
}));

const renderWithProviders = (component: React.ReactElement) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{component}</QueryClientProvider>);
};

const mockCard = { id: 1, title: 'Test Card', column_id: 1, position: 0, created_at: '2024-01-01', updated_at: '2024-01-01' };

describe('Card with Drag', () => {
  beforeEach(() => {
    handleState.target = null;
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

  it('renders card title', () => {
    renderWithProviders(<Card card={mockCard} index={0} />);
    expect(screen.getByText('Test Card')).toBeInTheDocument();
  });

  it('renders card with role button', () => {
    renderWithProviders(<Card card={mockCard} index={0} />);
    expect(screen.getAllByRole('button').length).toBeGreaterThan(0);
  });

  it('keeps the DnD handle on the wrapper, not the focusable card face', () => {
    renderWithProviders(<Card card={mockCard} index={0} />);
    const face = screen.getByLabelText('Open card details');
    const wrapper = screen.getByTestId('sortable-wrapper');
    expect(handleState.target).toBe(wrapper);
    expect(handleState.target).not.toBe(face);
    expect(face).toHaveAttribute('role', 'button');
    expect(face).toHaveAttribute('tabindex', '0');
    expect(wrapper.contains(face)).toBe(true);
  });

  it('opens the detail panel on Enter and Space from the card face (keyboard drag starts on the wrapper)', () => {
    for (const key of ['Enter', ' ']) {
      const { unmount } = renderWithProviders(<Card card={mockCard} index={0} />);
      const face = screen.getByLabelText('Open card details');
      expect(screen.queryByTestId('detail-panel')).not.toBeInTheDocument();
      fireEvent.keyDown(face, { key });
      expect(screen.getByTestId('detail-panel')).toHaveAttribute('data-open', 'true');
      unmount();
    }
  });
});

describe('ColumnDroppable', () => {
  it('file exists', async () => {
    const fs = await import('fs');
    expect(fs.existsSync('./src/features/columns/column-droppable.tsx')).toBe(true);
  });
});
