import { useDragOperation, useDroppable } from '@dnd-kit/react';
import { CollisionPriority } from '@dnd-kit/abstract';

interface ColumnDroppableProps {
  columnId: number;
  children: (props: {
    isDropTarget: boolean;
  }) => React.ReactNode;
}

interface TargetData {
  columnId?: number;
  card?: { column_id?: number };
}

export function ColumnDroppable({ columnId, children }: ColumnDroppableProps) {
  const { isDropTarget, ref } = useDroppable({
    id: `column-${columnId}`,
    data: {
      columnId,
    },
    type: 'column',
    accept: 'card',
    // Nested card sortables win collisions; keep the modern default detector.
    collisionPriority: CollisionPriority.Low,
  });
  const { target } = useDragOperation();

  // Legacy `isOver` was true while hovering ANY card inside the column too.
  // Modern `isDropTarget` means "this exact droppable won the collision", and
  // the nested card sortables (correctly) outrank the column. Preserve the
  // column-wide outline by also checking which column the target belongs to.
  const targetData = target?.data as TargetData | undefined;
  const isOver = isDropTarget
    || targetData?.columnId === columnId
    || targetData?.card?.column_id === columnId;

  return (
    <div
      ref={ref}
      data-testid="column-droppable"
      className="flex min-h-0 flex-1 flex-col"
      style={{
        // Outline comes from the provider-managed `data-drop-target` attribute
        // (index.css); an inline `outline: none` here would override it.
        transition: 'outline 150ms ease-in-out',
        position: 'relative',
      }}
    >
      {isOver && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            height: '2px',
            backgroundColor: 'rgba(20, 184, 166, 0.6)',
            top: 0,
            transition: 'all 100ms linear',
          }}
        />
      )}
      {children({ isDropTarget: isOver })}
    </div>
  );
}
