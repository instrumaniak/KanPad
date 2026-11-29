import type { Meta, StoryObj } from '@storybook/react-vite';
import { ColumnHeader } from './column-header';
import type { Column } from './use-columns';

const baseColumn: Column = {
  id: 7,
  name: 'Pending',
  position: 0,
  board_id: 1,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  cards: [],
  total_cards: 2,
  matching_cards: 1,
};

const meta = {
  title: 'Features/Columns/ColumnHeader',
  component: ColumnHeader,
  tags: ['autodocs'],
  args: { column: baseColumn },
} satisfies Meta<typeof ColumnHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Authoritative unfiltered count (server total, not embedded cards.length). */
export const TotalCount: Story = {};

/** Under active search/filters the matching count is shown instead. */
export const FilteredCount: Story = {
  args: { filterActive: true },
};

/** Zero counts omit the visible badge; under filters an sr-only text remains. */
export const ZeroCount: Story = {
  args: { column: { ...baseColumn, total_cards: 0, matching_cards: 0 } },
};

export const ZeroMatchingUnderFilter: Story = {
  args: { filterActive: true, column: { ...baseColumn, total_cards: 4, matching_cards: 0 } },
};

/** The grip disappears when the board has a single column. */
export const SingleColumn: Story = {
  args: { canReorder: false },
};
