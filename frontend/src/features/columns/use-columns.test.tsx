/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useColumns,
  useCreateColumn,
  useUpdateColumn,
  useDeleteColumn,
  useSortCards,
  useMoveAllCards,
  useLoadMoreColumnCards,
  useReorderColumn,
  columnQueryKey,
} from './use-columns';

vi.mock('./columns.api', () => ({
  fetchColumns: vi.fn(),
  createColumn: vi.fn(),
  updateColumn: vi.fn(),
  deleteColumn: vi.fn(),
  sortCards: vi.fn(),
  moveAllCards: vi.fn(),
}));

vi.mock('../cards/cards.api', () => ({
  fetchCards: vi.fn(),
}));

const toastHelpers = vi.hoisted(() => ({ showError: vi.fn(), showSuccess: vi.fn() }));
vi.mock('@/lib/toast-helpers', () => ({
  useToastHelpers: () => ({ showError: toastHelpers.showError, showSuccess: toastHelpers.showSuccess }),
}));

const sessionEpoch = vi.hoisted(() => ({ value: 0 }));
vi.mock('@/lib/query-client-reset', () => ({
  currentSessionEpoch: () => sessionEpoch.value,
}));

import {
  fetchColumns,
  createColumn,
  updateColumn,
  deleteColumn,
  sortCards,
  moveAllCards,
} from './columns.api';
import { fetchCards } from '../cards/cards.api';

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
};

describe('useColumns', () => {
  beforeEach(() => vi.clearAllMocks());

  it('fetches columns for a board', async () => {
    (fetchColumns as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: [] });
    const { result } = renderHook(() => useColumns(1), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchColumns).toHaveBeenCalledWith(1, { embedLimit: 10, filters: undefined });
  });

  it('does not fetch when boardId is falsy', async () => {
    const { result } = renderHook(() => useColumns(0), { wrapper: createWrapper() });
    expect(result.current.isFetching).toBe(false);
    expect(fetchColumns).not.toHaveBeenCalled();
  });
});

describe('useCreateColumn', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates a column and invalidates queries', async () => {
    (createColumn as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { id: 1, name: 'New', position: 0, board_id: 1, cards: [], created_at: '', updated_at: '' },
    });
    const { result } = renderHook(() => useCreateColumn(), { wrapper: createWrapper() });
    result.current.mutate({ boardId: 1, data: { name: 'New' } });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(createColumn).toHaveBeenCalledWith(1, { name: 'New' });
  });
});

describe('useUpdateColumn', () => {
  beforeEach(() => vi.clearAllMocks());

  it('updates a column and invalidates queries', async () => {
    (updateColumn as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { id: 1, name: 'Updated', position: 0, board_id: 1, cards: [], created_at: '', updated_at: '' },
    });
    const { result } = renderHook(() => useUpdateColumn(), { wrapper: createWrapper() });
    result.current.mutate({ id: 1, data: { name: 'Updated' } });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(updateColumn).toHaveBeenCalledWith(1, { name: 'Updated' });
  });
});

describe('useDeleteColumn', () => {
  beforeEach(() => vi.clearAllMocks());

  it('deletes a column and invalidates queries', async () => {
    (deleteColumn as ReturnType<typeof vi.fn>).mockResolvedValueOnce(undefined);
    const { result } = renderHook(() => useDeleteColumn(), { wrapper: createWrapper() });
    result.current.mutate(1);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(deleteColumn).toHaveBeenCalledWith(1);
  });
});

describe('useSortCards', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sorts cards in a column and invalidates queries', async () => {
    (sortCards as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { id: 1, name: 'Col', position: 0, board_id: 5, cards: [], created_at: '', updated_at: '' },
    });
    const { result } = renderHook(() => useSortCards(), { wrapper: createWrapper() });
    result.current.mutate({ columnId: 1, order: 'asc' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(sortCards).toHaveBeenCalledWith(1, 'asc');
  });

  it('sorts cards in desc order', async () => {
    (sortCards as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { id: 1, name: 'Col', position: 0, board_id: 5, cards: [], created_at: '', updated_at: '' },
    });
    const { result } = renderHook(() => useSortCards(), { wrapper: createWrapper() });
    result.current.mutate({ columnId: 1, order: 'desc' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(sortCards).toHaveBeenCalledWith(1, 'desc');
  });
});

describe('useMoveAllCards', () => {
  beforeEach(() => vi.clearAllMocks());

  it('moves all cards and invalidates queries', async () => {
    (moveAllCards as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { moved_count: 3 },
    });
    const { result } = renderHook(() => useMoveAllCards(), { wrapper: createWrapper() });
    result.current.mutate({ sourceColumnId: 1, targetColumnId: 2 });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(moveAllCards).toHaveBeenCalledWith(1, 2);
  });
});

describe('columnQueryKey', () => {
  it('includes filters when active and stays canonical when unfiltered', () => {
    expect(columnQueryKey(1)).toEqual(['columns', 1]);
    expect(columnQueryKey(1, { search: 'foo', labels: [2, 1] })).toEqual([
      'columns',
      1,
      { search: 'foo', labels: [1, 2] },
    ]);
  });
});

describe('useReorderColumn', () => {
  const makeColumns = () => [
    { id: 1, board_id: 1, name: 'Alpha', position: 0, total_cards: 0, matching_cards: 0, cards: [] },
    { id: 2, board_id: 1, name: 'Beta', position: 1, total_cards: 0, matching_cards: 0, cards: [] },
    { id: 3, board_id: 1, name: 'Gamma', position: 2, total_cards: 0, matching_cards: 0, cards: [] },
  ];
  const reorder = (old: any[] | undefined) => (old ? [old[2], old[0], old[1]] : old);

  let queryClient: QueryClient;
  let wrapper: ({ children }: { children: React.ReactNode }) => React.JSX.Element;

  beforeEach(() => {
    vi.clearAllMocks();
    sessionEpoch.value = 0;
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    wrapper = ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
  });

  it('sends exactly {position} and never spreads the column object', async () => {
    (updateColumn as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: {} });
    const { result } = renderHook(
      () => useReorderColumn({ boardId: 1, activeKey: ['columns', 1] }),
      { wrapper },
    );
    await result.current.mutateAsync({
      id: 2, position: 0, activeKey: ['columns', 1], optimistic: reorder,
    });
    expect(updateColumn).toHaveBeenCalledWith(2, { position: 0 });
  });

  it('optimistically reorders the cached Column[] at the captured key only', async () => {
    const key = ['columns', 1, { search: 'foo' }];
    const columns = makeColumns();
    queryClient.setQueryData(key, columns);
    queryClient.setQueryData(['columns', 1], columns);
    (updateColumn as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: {} });

    const { result } = renderHook(() => useReorderColumn({ boardId: 1, activeKey: key }), { wrapper });
    await result.current.mutateAsync({ id: 3, position: 0, activeKey: key, optimistic: reorder });

    expect(queryClient.getQueryData<any[]>(key)!.map((c) => c.id)).toEqual([3, 1, 2]);
    expect(queryClient.getQueryData<any[]>(['columns', 1])!.map((c) => c.id)).toEqual([1, 2, 3]);
  });

  it('invalidates only ["columns", boardId] and ["board", boardId]', async () => {
    (updateColumn as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: {} });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(
      () => useReorderColumn({ boardId: 1, activeKey: ['columns', 1] }),
      { wrapper },
    );
    await result.current.mutateAsync({
      id: 2, position: 0, activeKey: ['columns', 1], optimistic: reorder,
    });
    expect(invalidateSpy).toHaveBeenCalledTimes(2);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['columns', 1] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['board', 1] });
  });

  it('restores the exact drag-start array and shows one error toast on failure', async () => {
    const key = ['columns', 1];
    const columns = makeColumns();
    queryClient.setQueryData(key, columns);
    (updateColumn as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('network down'));

    const { result } = renderHook(() => useReorderColumn({ boardId: 1, activeKey: key }), { wrapper });
    await expect(
      result.current.mutateAsync({ id: 3, position: 0, activeKey: key, optimistic: reorder }),
    ).rejects.toThrow('network down');

    expect(queryClient.getQueryData<any[]>(key)!.map((c) => c.id)).toEqual([1, 2, 3]);
    expect(queryClient.getQueryData(key)).toEqual(columns);
    expect(toastHelpers.showError).toHaveBeenCalledTimes(1);
    expect(toastHelpers.showError).toHaveBeenCalledWith('Failed to reorder columns', 'network down');
  });

  it('skips the concrete rollback when the session epoch changed', async () => {
    const key = ['columns', 1];
    const columns = makeColumns();
    queryClient.setQueryData(key, columns);
    let rejectRequest!: (error: Error) => void;
    (updateColumn as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise((_resolve, reject) => { rejectRequest = reject; }),
    );

    const { result } = renderHook(() => useReorderColumn({ boardId: 1, activeKey: key }), { wrapper });
    const promise = result.current.mutateAsync({
      id: 3, position: 0, activeKey: key, optimistic: reorder,
    });
    await waitFor(() => expect(updateColumn).toHaveBeenCalled());
    sessionEpoch.value = 1;
    rejectRequest(new Error('session changed'));
    await expect(promise).rejects.toThrow('session changed');

    // Optimistically reordered array is left alone — a new session must not
    // inherit the previous user's cache snapshot.
    expect(queryClient.getQueryData<any[]>(key)!.map((c) => c.id)).toEqual([3, 1, 2]);
    expect(toastHelpers.showError).not.toHaveBeenCalled();
  });

  it('serializes synchronous double-submits via a ref guard', async () => {
    let resolveRequest!: (value: unknown) => void;
    (updateColumn as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise((resolve) => { resolveRequest = resolve; }),
    );
    const { result } = renderHook(
      () => useReorderColumn({ boardId: 1, activeKey: ['columns', 1] }),
      { wrapper },
    );

    const first = result.current.mutateAsync({
      id: 2, position: 0, activeKey: ['columns', 1], optimistic: reorder,
    });
    const second = result.current.mutateAsync({
      id: 3, position: 1, activeKey: ['columns', 1], optimistic: reorder,
    });
    await expect(second).resolves.toBeUndefined();
    expect(updateColumn).toHaveBeenCalledTimes(1);

    resolveRequest({ data: {} });
    await first;
  });
});

describe('useLoadMoreColumnCards', () => {
  beforeEach(() => vi.clearAllMocks());

  it('dedupes merged cards and appends new ones', async () => {
    (fetchCards as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: [{ id: 2, title: 'B' }, { id: 3, title: 'C' }],
      page: 2,
      limit: 20,
      total: 3,
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['columns', 1], [
      { id: 10, board_id: 1, name: 'Col', position: 0, total_cards: 3, matching_cards: 3, cards: [{ id: 1, title: 'A' }, { id: 2, title: 'B' }] },
    ]);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useLoadMoreColumnCards(1, 10), { wrapper });
    await result.current.loadMore();
    await waitFor(() => {
      const cols = queryClient.getQueryData<any[]>(['columns', 1]);
      expect(cols?.[0].cards.map((c: any) => c.id)).toEqual([1, 2, 3]);
    });
  });
});
