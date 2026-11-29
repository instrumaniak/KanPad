import type { Column } from './columns.api';

// One formatter for every surface that renders a column count (header, compact
// drag preview). Counts come from the server totals, never embedded cards.
const formatter = new Intl.NumberFormat();

export function formatColumnCount(count: number): string {
  return formatter.format(count);
}

export function columnAuthoritativeCount(column: Column, filterActive: boolean): number {
  return filterActive ? column.matching_cards : column.total_cards;
}

export function columnCountLabel(count: number, filterActive: boolean): string {
  return `${count} ${filterActive ? 'matching cards' : 'cards'}`;
}
