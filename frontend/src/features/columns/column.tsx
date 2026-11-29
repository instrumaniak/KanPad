import { memo, useMemo, useState } from 'react';
import { useSortable } from '@dnd-kit/react/sortable';
import { usePrefersReducedMotion } from '@/hooks/use-prefers-reduced-motion';
import { NO_SORTING_PLUGINS } from '../cards/sortable-plugins';
import { ColumnCardList } from './column-card-list';
import { ColumnHeader } from './column-header';
import { ColumnDroppable } from './column-droppable';
import { AddCardInput } from '../cards/add-card-input';
import { type Column as ColumnType, type BoardColumnFilters } from './use-columns';
import type { Card as CardType2 } from '../cards/use-cards';
import { useBreakpoint } from '@/hooks/use-breakpoint';

interface ColumnProps {
  column: ColumnType;
  boardId: number;
  nextColumnId?: number;
  moveTargets?: Array<Pick<ColumnType, 'id' | 'name'>>;
  onDeleted?: () => void;
  filterActive?: boolean;
  filters?: BoardColumnFilters;
  index: number;
  canReorder?: boolean;
}

export const Column = memo(function Column({
  column,
  boardId,
  nextColumnId,
  moveTargets = [],
  onDeleted,
  filterActive = false,
  filters,
  index,
  canReorder = true,
}: ColumnProps) {
  const [newCardId, setNewCardId] = useState<number | undefined>();
  const breakpoint = useBreakpoint();
  const prefersReducedMotion = usePrefersReducedMotion();
  // Stable data identity: a fresh object literal on every render would churn
  // the sortable's subscriptions during a drag.
  const sortableData = useMemo(() => ({ columnId: column.id }), [column.id]);
  const { ref, handleRef, isDragging } = useSortable<{ columnId: number }>({
    id: `column-order-${column.id}`,
    index,
    type: 'column',
    accept: 'column',
    data: sortableData,
    plugins: NO_SORTING_PLUGINS,
    transition: prefersReducedMotion
      ? null
      : { duration: 250, easing: 'cubic-bezier(0.25, 1, 0.5, 1)' },
  });

  const handleCardCreated = (card: CardType2) => {
    setNewCardId(card.id);
    setTimeout(() => setNewCardId(undefined), 500);
  };

  const isMobile = breakpoint === 'mobile';

  return (
    <div
      ref={ref}
      className={`flex h-full shrink-0 flex-col rounded-lg ${isMobile ? 'w-[17rem] max-w-[calc(100vw-2rem)]' : 'min-w-[320px] max-w-[320px]'}`}
      data-column-id={column.id}
    >
      <ColumnHeader
        column={column}
        moveTargets={moveTargets}
        onDeleted={onDeleted}
        filterActive={filterActive}
        handleRef={canReorder ? handleRef : undefined}
        isDragging={isDragging}
        canReorder={canReorder}
      />

      {/* Layout contract (button placement): the scroller is content-sized —
          NO flex-1 — so it only takes as much height as the cards need and
          "+ Add a card" rides right below the content. On overflow the scroller
          alone shrinks (min-h-0), pinning the footer to the bottom of the
          column's *visible* height. The footer lives INSIDE the droppable so
          the drop zone keeps the full column body below the header (empty
          columns would otherwise collapse their drop target to a stub). */}
      <ColumnDroppable columnId={column.id}>
        {({ isDropTarget }) => (
          <>
            <div
              className={`flex min-h-0 flex-col transition-colors ${
                isDropTarget ? 'bg-teal-500/10' : ''
              }`}
            >
              <ColumnCardList
                cards={column.cards}
                columnId={column.id}
                boardId={boardId}
                totalCards={
                  filterActive
                    ? (column as ColumnType & { matching_cards?: number }).matching_cards ?? column.cards.length
                    : (column as ColumnType & { total_cards?: number }).total_cards
                }
                newCardId={newCardId}
                filters={filters}
              />
            </div>
            <div className="p-2">
              <AddCardInput columnId={column.id} nextColumnId={nextColumnId} onCardCreated={handleCardCreated} />
            </div>
          </>
        )}
      </ColumnDroppable>
    </div>
  );
});
