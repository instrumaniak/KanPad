import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CollisionPriority } from '@dnd-kit/abstract';
import { ColumnDroppable } from './column-droppable';

const droppableState = vi.hoisted(() => ({
  input: null as null | Record<string, unknown>,
  isDropTarget: false,
  targetData: null as null | { columnId?: number; card?: { column_id?: number } },
  ref: (node: HTMLElement | null) => { void node; },
}));

vi.mock('@dnd-kit/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/react')>();
  return {
    ...actual,
    useDroppable: (input: Record<string, unknown>) => {
      droppableState.input = input;
      return { isDropTarget: droppableState.isDropTarget, ref: droppableState.ref };
    },
    useDragOperation: () => ({
      source: null,
      target: droppableState.targetData ? { data: droppableState.targetData } : null,
    }),
  };
});

const renderWithProviders = (component: React.ReactElement) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{component}</QueryClientProvider>);
};

describe('ColumnDroppable', () => {
  beforeEach(() => {
    droppableState.isDropTarget = false;
    droppableState.input = null;
    droppableState.targetData = null;
  });

  it('renders drop zone container', () => {
    renderWithProviders(
      <ColumnDroppable columnId={1}>
        {() => <div data-testid="drop-zone">Normal</div>}
      </ColumnDroppable>
    );
    expect(screen.getByTestId('drop-zone')).toBeInTheDocument();
  });

  it('renders children', () => {
    renderWithProviders(
      <ColumnDroppable columnId={1}>
        {() => <span>Column content</span>}
      </ColumnDroppable>
    );
    expect(screen.getByText('Column content')).toBeInTheDocument();
  });

  it('configures a low-priority column droppable that accepts cards', () => {
    renderWithProviders(
      <ColumnDroppable columnId={7}>
        {() => <div>content</div>}
      </ColumnDroppable>
    );
    expect(droppableState.input).toEqual(expect.objectContaining({
      id: 'column-7',
      data: { columnId: 7 },
      type: 'column',
      accept: 'card',
      collisionPriority: CollisionPriority.Low,
    }));
    expect(droppableState.input).not.toHaveProperty('collisionDetector');
  });

  it('keeps the column outline while a nested card is the collision target', () => {
    droppableState.targetData = { card: { column_id: 1 } };
    renderWithProviders(
      <ColumnDroppable columnId={1}>
        {({ isDropTarget }) => <div data-testid="inner-card">{String(isDropTarget)}</div>}
      </ColumnDroppable>,
    );
    const zone = screen.getByTestId('column-droppable');
    expect(screen.getByTestId('inner-card')).toHaveTextContent('true');
    // Top bar is rendered; the outline itself is driven by the provider's
    // data-drop-target attribute, not by an inline style.
    expect(zone.querySelector('div[style*="background-color"]')).not.toBeNull();
  });

  it('exposes isDropTarget (renamed from isOver) to the render prop', () => {
    droppableState.isDropTarget = true;
    renderWithProviders(
      <ColumnDroppable columnId={1}>
        {({ isDropTarget }) => <div data-testid="drop-state">{String(isDropTarget)}</div>}
      </ColumnDroppable>
    );
    expect(screen.getByTestId('drop-state')).toHaveTextContent('true');
    const zone = screen.getByTestId('column-droppable');
    expect(zone.querySelector('div[style*="background-color"]')).not.toBeNull();
  });
});
