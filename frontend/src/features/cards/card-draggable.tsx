import { useSortable } from '@dnd-kit/react/sortable';
import type { Plugins } from '@dnd-kit/abstract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type Card as CardType, type DragData } from './use-cards';
import { usePrefersReducedMotion } from '@/hooks/use-prefers-reduced-motion';
import { useDragDisabled } from './drag-disabled-context';

export interface CardDraggableRenderProps {
  isDragging: boolean;
  isDropping: boolean;
  /** Attach to the sortable element. */
  ref: (element: Element | null) => void;
  /** Attach to the keyboard/pointer activator (same element as `ref` here). */
  handleRef: (element: Element | null) => void;
}

// The default OptimisticSortingPlugin physically moves React-owned DOM nodes
// with insertAdjacentElement, which leaves orphaned/ghost nodes behind when
// React Query refetches. All sorting state lives in our cache instead.
// Stable module-level reference so its identity never changes during a drag.
const NO_SORTING_PLUGINS: Plugins = [];

interface CardDraggableProps {
  card: CardType;
  index: number;
  isDragDisabled?: boolean;
  children: (props: CardDraggableRenderProps) => React.ReactNode;
}

export function CardDraggable({ card, index, isDragDisabled = false, children }: CardDraggableProps) {
  const [isHovered, setIsHovered] = useState(false);
  const prefersReducedMotion = usePrefersReducedMotion();
  const dragDisabledByContext = useDragDisabled();
  const disabled = isDragDisabled || dragDisabledByContext;

  const { ref, handleRef, isDragging, isDropping } = useSortable<DragData & { index: number }>({
    id: `card-${card.id}`,
    index,
    data: {
      cardId: card.id,
      sourceColumnId: card.column_id ?? undefined,
      card,
      index,
    },
    type: 'card',
    accept: 'card',
    group: card.column_id ?? undefined,
    disabled,
    // All reordering is owned by the React Query cache (onDragOver / keyboard
    // controller). No plugin may relocate the React-owned wrapper element.
    plugins: NO_SORTING_PLUGINS,
    // Only nulls the ~250ms index-change transition, not the overlay drop
    // animation (which is configured on DragOverlay in drag-drop-context).
    transition: prefersReducedMotion
      ? null
      : { duration: 250, easing: 'cubic-bezier(0.25, 1, 0.5, 1)' },
  });

  // The wrapper is the sortable element AND the activator. The inner card face
  // keeps its own Enter/Space handler for opening the detail panel: modern
  // KeyboardSensor calls stopImmediatePropagation() on a valid start, so using
  // the card face as the handle would swallow that panel-open keydown.
  const activatorRef = useRef<HTMLDivElement | null>(null);
  const setActivatorRef = useCallback(
    (element: Element | null) => {
      activatorRef.current = (element as HTMLDivElement | null) ?? null;
      ref(element);
      handleRef(element);
    },
    [ref, handleRef],
  );

  // OptimisticSortingPlugin's insertAdjacentElement detaches the node, which
  // blurs it in real browsers. React's synthetic onBlur is not reliable during
  // that DOM move, so use a native capture listener for the whole drag.
  useEffect(() => {
    if (!isDragging) return;
    const refocus = (event: FocusEvent) => {
      // Only recover focus lost to DOM detachment, never a deliberate Tab.
      if (event.relatedTarget !== null) return;
      const handle = activatorRef.current;
      if (!handle || !handle.contains(event.target as Node)) return;
      handle.focus({ preventScroll: true });
    };
    document.addEventListener('focusout', refocus, true);
    return () => document.removeEventListener('focusout', refocus, true);
  }, [isDragging]);

  return (
    <div
      ref={setActivatorRef}
      data-card-id={card.id}
      aria-label="Drag card"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      style={{
        opacity: isDragging || isDropping ? 0.5 : 1,
        boxShadow: isDragging
          ? '0 10px 20px rgba(0,0,0,0.15)'
          : isHovered
          ? '0 4px 6px rgba(0,0,0,0.1)'
          : '0 1px 3px rgba(0,0,0,0.1)',
        cursor: disabled ? 'default' : isDragging || isDropping ? 'grabbing' : isHovered ? 'grab' : 'pointer',
      }}
    >
      {children({ isDragging, isDropping, ref, handleRef })}
    </div>
  );
}
