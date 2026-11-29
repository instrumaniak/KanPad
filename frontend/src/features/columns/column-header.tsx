import { useState, useRef, useEffect } from 'react';
import { GripVertical, MoreHorizontal, ChevronRight, ArrowUpDown, ArrowUp, ArrowDown, MoveHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUpdateColumn, useDeleteColumn, useSortCards, useMoveAllCards, type Column } from './use-columns';
import { useToastHelpers } from '@/lib/toast-helpers';
import { useBreakpoint } from '@/hooks/use-breakpoint';
import { columnAuthoritativeCount, columnCountLabel, formatColumnCount } from './column-count';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface ColumnHeaderProps {
  column: Column;
  moveTargets?: Array<Pick<Column, 'id' | 'name'>>;
  onDeleted?: () => void;
  filterActive?: boolean;
  /** Attach dnd-kit's handleRef to the grip button. Omitted when un-sortable. */
  handleRef?: (element: Element | null) => void;
  isDragging?: boolean;
  /** A single column cannot be reordered, so the grip is hidden. */
  canReorder?: boolean;
}

export function ColumnHeader({
  column,
  moveTargets = [],
  onDeleted,
  filterActive = false,
  handleRef,
  isDragging = false,
  canReorder = true,
}: ColumnHeaderProps) {
  const authoritativeCount = columnAuthoritativeCount(column, filterActive);
  const countLabel = columnCountLabel(authoritativeCount, filterActive);
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(column.name);
  const [showMenu, setShowMenu] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [showMoveMenu, setShowMoveMenu] = useState(false);

  const sortMenuRef = useRef<HTMLDivElement>(null);
  const moveMenuRef = useRef<HTMLDivElement>(null);
  const updateMutation = useUpdateColumn();
  const deleteMutation = useDeleteColumn();
  const sortMutation = useSortCards();
  const moveMutation = useMoveAllCards();
  const { showSuccess, showError } = useToastHelpers();
  const breakpoint = useBreakpoint();
  const isMobile = breakpoint === 'mobile';

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(event.target as Node)) {
        setShowSortMenu(false);
      }
      if (moveMenuRef.current && !moveMenuRef.current.contains(event.target as Node)) {
        setShowMoveMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleStartEdit = () => {
    setEditValue(column.name);
    setIsEditing(true);
    setShowMenu(false);
  };

  const handleSave = async () => {
    const trimmed = editValue.trim();
    if (!trimmed || trimmed === column.name) {
      setIsEditing(false);
      setEditValue(column.name);
      return;
    }

    try {
      await updateMutation.mutateAsync({ id: column.id, data: { name: trimmed } });
      showSuccess('Column renamed');
      setIsEditing(false);
    } catch (err) {
      showError(
        'Failed to rename column',
        err instanceof Error ? err.message : 'Something went wrong',
      );
      setEditValue(column.name);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleSave();
    } else if (e.key === 'Escape') {
      setIsEditing(false);
      setEditValue(column.name);
    }
  };

  const handleDelete = async () => {
    try {
      await deleteMutation.mutateAsync(column.id);
      setShowDeleteDialog(false);
      showSuccess('Column deleted');
      onDeleted?.();
    } catch (err) {
      showError(
        'Failed to delete column',
        err instanceof Error ? err.message : 'Something went wrong',
      );
    }
  };

  const handleSort = async (order: 'asc' | 'desc') => {
    try {
      await sortMutation.mutateAsync({ columnId: column.id, order });
      showSuccess(order === 'asc' ? 'Sorted: Oldest first' : 'Sorted: Newest first');
      setShowSortMenu(false);
      setShowMenu(false);
    } catch (err) {
      showError(
        'Failed to sort cards',
        err instanceof Error ? err.message : 'Something went wrong',
      );
    }
  };

  const handleMoveAll = async (targetColumnId: number) => {
    try {
      const result = await moveMutation.mutateAsync({ sourceColumnId: column.id, targetColumnId });
      showSuccess(`${result.data.moved_count} cards moved`);
      setShowMoveMenu(false);
      setShowMenu(false);
    } catch (err) {
      showError(
        'Failed to move cards',
        err instanceof Error ? err.message : 'Something went wrong',
      );
    }
  };

  const otherColumns = moveTargets.filter((c) => c.id !== column.id);

  return (
    <div className="flex items-center gap-1 px-2 py-2">
      {canReorder && (
        <button
          type="button"
          ref={handleRef}
          data-testid="column-drag-handle"
          aria-label={`Reorder ${column.name} column`}
          title="Drag to reorder column"
          className={`inline-flex shrink-0 touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          } ${isMobile ? 'min-h-[48px] min-w-[48px]' : 'h-7 w-6'}`}
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
      )}

      <div className="flex min-w-0 flex-1 items-center gap-1">
        {isEditing ? (
          <input
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onBlur={handleSave}
            onKeyDown={handleKeyDown}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            className={`min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-sm font-semibold ${isMobile ? 'min-h-[48px]' : ''}`}
          />
        ) : (
          <button
            onClick={handleStartEdit}
            className={`min-w-0 flex-1 truncate text-left text-sm font-semibold hover:bg-muted/50 rounded px-2 py-1 ${isMobile ? 'min-h-[48px]' : ''}`}
          >
            {column.name}
          </button>
        )}
        {authoritativeCount > 0 ? (
          <span data-testid="column-card-count" className="shrink-0 tabular-nums text-sm">
            <span aria-hidden="true">{formatColumnCount(authoritativeCount)}</span>
            <span className="sr-only">{countLabel}</span>
          </span>
        ) : filterActive ? (
          // "No matches" must be distinguishable from an empty/unfiltered
          // column for screen readers, even though the badge is hidden.
          <span className="sr-only">{countLabel}</span>
        ) : null}
      </div>

      <div className="relative">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Column actions"
          className={isMobile ? 'h-12 w-12' : 'h-7 w-7'}
          onClick={() => setShowMenu(!showMenu)}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>

        {showMenu && (
          <div className="absolute right-0 top-full z-10 mt-1 w-48 rounded-md border bg-popover p-1 shadow-md">
            <button
              onClick={handleStartEdit}
              className={`flex w-full items-center rounded px-2 py-1.5 text-sm hover:bg-accent ${isMobile ? 'min-h-[48px]' : ''}`}
            >
              Rename
            </button>
            <div className="relative">
              <button
                onClick={() => !filterActive && setShowSortMenu(!showSortMenu)}
                disabled={filterActive}
                aria-disabled={filterActive}
                title={filterActive ? 'Clear search and filters to sort cards' : undefined}
                className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-sm ${filterActive ? 'cursor-not-allowed opacity-50' : 'hover:bg-accent'} ${isMobile ? 'min-h-[48px]' : ''}`}
              >
                <span className="flex items-center gap-2">
                  <ArrowUpDown className="h-4 w-4" />
                  Sort by Date
                </span>
                <ChevronRight className="h-4 w-4" />
              </button>
              {!filterActive && showSortMenu && (
                <div ref={sortMenuRef} className={`absolute z-20 w-40 rounded-md border bg-popover p-1 shadow-md ${isMobile ? 'top-full left-0 mt-1' : 'left-full top-0 ml-1'}`}>
                  <button
                    onClick={() => handleSort('asc')}
                    className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent ${isMobile ? 'min-h-[48px]' : ''}`}
                  >
                    <ArrowUp className="h-4 w-4" />
                    Ascending (Oldest first)
                  </button>
                  <button
                    onClick={() => handleSort('desc')}
                    className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent ${isMobile ? 'min-h-[48px]' : ''}`}
                  >
                    <ArrowDown className="h-4 w-4" />
                    Descending (Newest first)
                  </button>
                </div>
              )}
            </div>
            {otherColumns.length > 0 && (
              <div className="relative">
                <button
                  onClick={() => !filterActive && setShowMoveMenu(!showMoveMenu)}
                  disabled={filterActive}
                  aria-disabled={filterActive}
                  title={filterActive ? 'Clear search and filters to move all cards' : undefined}
                  className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-sm ${filterActive ? 'cursor-not-allowed opacity-50' : 'hover:bg-accent'} ${isMobile ? 'min-h-[48px]' : ''}`}
                >
                  <span className="flex items-center gap-2">
                    <MoveHorizontal className="h-4 w-4" />
                    Move All Cards
                  </span>
                  <ChevronRight className="h-4 w-4" />
                </button>
                {!filterActive && showMoveMenu && (
                  <div ref={moveMenuRef} className={`absolute z-20 w-40 rounded-md border bg-popover p-1 shadow-md ${isMobile ? 'top-full left-0 mt-1' : 'left-full top-0 ml-1'}`}>
                    {otherColumns.map((col) => (
                      <button
                        key={col.id}
                        onClick={() => handleMoveAll(col.id)}
                        className={`flex w-full items-center rounded px-2 py-1.5 text-sm hover:bg-accent ${isMobile ? 'min-h-[48px]' : ''}`}
                      >
                        {col.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {filterActive && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground" role="status">
                Clear search and filters to sort or move cards.
              </p>
            )}
            <button
              onClick={() => {
                setShowMenu(false);
                setShowDeleteDialog(true);
              }}
              className={`flex w-full items-center rounded px-2 py-1.5 text-sm text-destructive hover:bg-accent ${isMobile ? 'min-h-[48px]' : ''}`}
            >
              Delete
            </button>
          </div>
        )}
      </div>

      <Dialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete column?</DialogTitle>
            <DialogDescription>
              All cards in this column will be permanently deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDeleteDialog(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
