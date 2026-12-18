import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { E2E_API } from './api-base';
import { monitoringTest, assertNoErrors } from './test-utils';

/**
 * Card-move coverage across every column occupancy: a target column may hold
 * zero, one, or many cards. The old drag-drop suite only ever moved between
 * pre-populated columns, which missed the empty-target regression: the live
 * dragOver write bumped the empty target's `total_cards` and the resolver then
 * blocked the drop instead of appending.
 *
 * Conventions (AGENTS.md / frontend/CONVENTIONS.md): setup is API-only, UI is
 * used solely for the drag itself; no `waitForTimeout`; persistence is checked
 * through a second API call (DB re-read) and after a reload.
 */
const TEST_EMAIL = 'e2e-card-move-counts@test.local';
const TEST_PASSWORD = 'Test1234!';

interface BoardColumns {
  boardId: number;
  sourceId: number;
  targetId: number;
  spareId: number;
}

interface MoveCase {
  label: string;
  sourceCards: number;
  targetCards: number;
  /** `container` drops on the column droppable; `card` drops on a card. */
  drop: 'container' | 'card';
}

const MOVE_CASES: MoveCase[] = [
  { label: 'source 1 -> target 0 (container)', sourceCards: 1, targetCards: 0, drop: 'container' },
  { label: 'source 2 -> target 0 (container)', sourceCards: 2, targetCards: 0, drop: 'container' },
  { label: 'source 1 -> target 1 (over card)', sourceCards: 1, targetCards: 1, drop: 'card' },
  { label: 'source 1 -> target 1 (container)', sourceCards: 1, targetCards: 1, drop: 'container' },
  { label: 'source 1 -> target 3 (over card)', sourceCards: 1, targetCards: 3, drop: 'card' },
  { label: 'source 1 -> target 3 (container)', sourceCards: 1, targetCards: 3, drop: 'container' },
  { label: 'source 3 -> target 3 (over card)', sourceCards: 3, targetCards: 3, drop: 'card' },
  { label: 'source 3 -> target 3 (container)', sourceCards: 3, targetCards: 3, drop: 'container' },
];

async function fetchColumns(request: APIRequestContext, boardId: number) {
  const res = await request.get(`${E2E_API}/api/v1/boards/${boardId}/columns`);
  expect(res.ok()).toBeTruthy();
  return ((await res.json()).data ?? []) as Array<{
    id: number;
    total_cards: number;
    cards: Array<{ id: number; title: string }>;
  }>;
}

async function createSeededBoard(
  request: APIRequestContext,
  name: string,
  sourceCards: number,
  targetCards: number,
  titleFor: (column: number, index: number) => string = (column, index) => `C${column}-${index}`,
): Promise<BoardColumns & { cardIds: number[] }> {
  const res = await request.post(`${E2E_API}/api/v1/boards`, { data: { name } });
  expect(res.ok()).toBeTruthy();
  const boardId = (await res.json()).data.id as number;

  const columns = await fetchColumns(request, boardId);
  expect(columns.length).toBeGreaterThanOrEqual(3);
  const [source, target, spare] = columns;

  const cardIds: number[] = [];
  for (const [columnId, count] of [
    [source.id, sourceCards],
    [target.id, targetCards],
  ] as const) {
    for (let i = 0; i < count; i += 1) {
      const created = await request.post(`${E2E_API}/api/v1/cards`, {
        data: { title: titleFor(columnId, i), column_id: columnId },
      });
      expect(created.ok()).toBeTruthy();
      cardIds.push((await created.json()).data.id as number);
    }
  }

  // Guard the seed shape: assert the actual occupancy, don't trust the setup.
  const seeded = await fetchColumns(request, boardId);
  expect(seeded.find((c) => c.id === source.id)!.cards).toHaveLength(sourceCards);
  expect(seeded.find((c) => c.id === target.id)!.cards).toHaveLength(targetCards);
  return { boardId, sourceId: source.id, targetId: target.id, spareId: spare.id, cardIds };
}

/**
 * dnd-kit uses pointer events with a 5px activation distance — Playwright's
 * dragTo() uses the HTML5 Drag API and does not engage its sensors. No fixed
 * sleeps: the overlay mount/unmount is the synchronization point.
 */
async function dragTo(page: Page, source: Locator, target: Locator) {
  await source.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('dragTo: missing bounding box');

  const fx = from.x + from.width / 2;
  const fy = from.y + from.height / 2;
  const tx = to.x + to.width / 2;
  const ty = to.y + to.height / 2;

  await page.mouse.move(fx, fy);
  await page.mouse.down();
  await page.mouse.move(fx + 8, fy + 8, { steps: 4 });
  // A silent no-op drag would otherwise satisfy every post-drop invariant.
  await expect(page.locator('[data-dnd-overlay] > *')).toHaveCount(1, { timeout: 5000 });
  await page.mouse.move(tx, ty, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('[data-dnd-overlay] > *')).toHaveCount(0, { timeout: 5000 });
}

async function expectPersisted(
  page: Page,
  boardId: number,
  sourceId: number,
  targetId: number,
  cardId: number,
) {
  // Authoritative API/DB re-read (a different call than the mutation).
  await expect.poll(async () => {
    const cols = await fetchColumns(page.request, boardId);
    return {
      inSource: cols.find((c) => c.id === sourceId)!.cards.some((c) => c.id === cardId),
      inTarget: cols.find((c) => c.id === targetId)!.cards.some((c) => c.id === cardId),
    };
  }, { timeout: 10_000 }).toEqual({ inSource: false, inTarget: true });

  const detail = await page.request.get(`${E2E_API}/api/v1/cards/${cardId}`);
  expect(detail.ok()).toBeTruthy();
  expect((await detail.json()).data.column_id).toBe(targetId);
}

monitoringTest.describe('Card moves across zero / one / many card columns', () => {
  monitoringTest.beforeAll(async ({ request }) => {
    const res = await request.post(`${E2E_API}/api/v1/auth/register`, {
      data: { email: TEST_EMAIL, password: TEST_PASSWORD },
    });
    expect([201, 409]).toContain(res.status());
  });

  monitoringTest.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(TEST_EMAIL);
    await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForURL('/');
  });

  for (const [index, moveCase] of MOVE_CASES.entries()) {
    monitoringTest(moveCase.label, async ({ page, monitoring }) => {
      test.setTimeout(60_000);
      const board = await createSeededBoard(
        page.request,
        `Counts ${index}-${Date.now()}`,
        moveCase.sourceCards,
        moveCase.targetCards,
      );
      const cardId = board.cardIds[0]; // first card seeded in the source column

      await page.goto(`/board/${board.boardId}`);
      await page.waitForLoadState('networkidle');

      const sourceCard = page
        .locator(`[data-column-id="${board.sourceId}"] div[role="button"][aria-label="Open card details"]`)
        .filter({ hasText: `C${board.sourceId}-0` })
        .first();
      await expect(sourceCard).toBeVisible({ timeout: 10_000 });
      const target = moveCase.drop === 'card'
        ? page.locator(`[data-column-id="${board.targetId}"] div[role="button"][aria-label="Open card details"]`).first()
        : page.locator(`[data-column-id="${board.targetId}"] [data-testid="column-droppable"]`).first();
      await expect(target).toBeVisible({ timeout: 10_000 });

      await dragTo(page, sourceCard, target);

      // DOM agrees with the server, then survives a reload.
      await expect(page.locator(`[data-column-id="${board.targetId}"] [data-card-id="${cardId}"]`))
        .toHaveCount(1, { timeout: 10_000 });
      await expect(page.locator(`[data-column-id="${board.sourceId}"] [data-card-id="${cardId}"]`))
        .toHaveCount(0, { timeout: 10_000 });
      await expectPersisted(page, board.boardId, board.sourceId, board.targetId, cardId);

      await page.reload();
      await page.waitForLoadState('networkidle');
      await expect(page.locator(`[data-column-id="${board.targetId}"] [data-card-id="${cardId}"]`))
        .toHaveCount(1, { timeout: 10_000 });

      assertNoErrors(monitoring);
    });
  }

  monitoringTest('filtered view moves a visible card into a truly empty column', async ({ page, monitoring }) => {
    test.setTimeout(60_000);
    const board = await createSeededBoard(
      page.request,
      `Counts filtered ${Date.now()}`,
      2,
      0,
      (_column, index) => `Visible card ${index}`,
    );
    const cards = await fetchColumns(page.request, board.boardId);
    expect(cards.find((c) => c.id === board.sourceId)!.cards).toHaveLength(2);
    const cardId = board.cardIds[0];

    await page.goto(`/board/${board.boardId}`);
    await page.waitForLoadState('networkidle');
    const search = page.getByLabel('Search cards');
    await expect(search).toBeVisible({ timeout: 15_000 });
    const filtered = page.waitForResponse(
      (r) => r.request().method() === 'GET'
        && r.url().includes(`/boards/${board.boardId}/columns`)
        && r.url().includes('search=Visible'),
    );
    await search.fill('Visible');
    await filtered;

    const sourceCard = page
      .locator(`[data-column-id="${board.sourceId}"] div[role="button"][aria-label="Open card details"]`)
      .filter({ hasText: 'Visible card 0' })
      .first();
    const target = page.locator(`[data-column-id="${board.targetId}"] [data-testid="column-droppable"]`).first();
    await expect(sourceCard).toBeVisible({ timeout: 10_000 });
    await expect(target).toBeVisible({ timeout: 10_000 });

    await dragTo(page, sourceCard, target);
    await expectPersisted(page, board.boardId, board.sourceId, board.targetId, cardId);

    // Persistence under the same filter, then after clearing it.
    await page.reload();
    await page.waitForLoadState('networkidle');
    const refiltered = page.waitForResponse(
      (r) => r.request().method() === 'GET'
        && r.url().includes(`/boards/${board.boardId}/columns`)
        && r.url().includes('search=Visible'),
    );
    await page.getByLabel('Search cards').fill('Visible');
    await refiltered;
    await expect(page.locator(`[data-column-id="${board.targetId}"] [data-card-id="${cardId}"]`))
      .toHaveCount(1, { timeout: 10_000 });

    // Default unfiltered columns may be served from a fresh cache, so rely on
    // the DOM assertion (not a response wait) after clearing.
    await page.getByRole('button', { name: 'Clear search' }).first().click();
    await expect(page.locator(`[data-column-id="${board.targetId}"] [data-card-id="${cardId}"]`))
      .toHaveCount(1, { timeout: 10_000 });

    assertNoErrors(monitoring);
  });

  monitoringTest('filtered view moves a visible card into a visually-empty column that has hidden non-matching cards', async ({ page, monitoring }) => {
    test.setTimeout(60_000);
    // Reported case: target is non-empty in reality (has a non-matching card)
    // but renders as empty under the active filter. Dropping must append to the
    // real end (unambiguous) rather than blocking as "hidden-only".
    const board = await createSeededBoard(
      page.request,
      `Counts hidden-filter ${Date.now()}`,
      0,
      0,
      () => 'unused',
    );
    const sourceRes = await page.request.post(`${E2E_API}/api/v1/cards`, {
      data: { title: 'Alpha match', column_id: board.sourceId, position: 0 },
    });
    expect(sourceRes.ok()).toBe(true);
    const sourceCard = (await sourceRes.json()).data as { id: number };
    const hiddenRes = await page.request.post(`${E2E_API}/api/v1/cards`, {
      data: { title: 'Zzz hidden', column_id: board.targetId, position: 0 },
    });
    expect(hiddenRes.ok()).toBe(true);
    const hiddenCard = (await hiddenRes.json()).data as { id: number };

    await page.goto(`/board/${board.boardId}`);
    await page.waitForLoadState('networkidle');
    const search = page.getByLabel('Search cards');
    await expect(search).toBeVisible({ timeout: 15_000 });
    const filtered = page.waitForResponse(
      (r) => r.request().method() === 'GET'
        && r.url().includes(`/boards/${board.boardId}/columns`)
        && r.url().includes('search=Alpha'),
    );
    await search.fill('Alpha');
    await filtered;

    const source = page
      .locator(`[data-column-id="${board.sourceId}"] div[role="button"][aria-label="Open card details"]`)
      .filter({ hasText: 'Alpha match' })
      .first();
    const target = page.locator(`[data-column-id="${board.targetId}"] [data-testid="column-droppable"]`).first();
    await expect(source).toBeVisible({ timeout: 10_000 });
    await expect(target).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(`[data-column-id="${board.targetId}"] [data-card-id]`)).toHaveCount(0);

    await dragTo(page, source, target);

    await expect(page.locator(`[data-column-id="${board.targetId}"] [data-card-id="${sourceCard.id}"]`))
      .toHaveCount(1, { timeout: 10_000 });
    await expect(page.locator(`[data-column-id="${board.sourceId}"] [data-card-id="${sourceCard.id}"]`))
      .toHaveCount(0, { timeout: 10_000 });
    // The hidden non-matching card stays hidden under the filter.
    await expect(page.locator(`[data-column-id="${board.targetId}"] [data-card-id="${hiddenCard.id}"]`))
      .toHaveCount(0);

    await expectPersisted(page, board.boardId, board.sourceId, board.targetId, sourceCard.id);
    // Append-to-real-end: the moved card sits after the hidden card in the
    // authoritative column order, not before it.
    const persisted = await fetchColumns(page.request, board.boardId);
    expect(persisted.find((c) => c.id === board.targetId)!.cards.map((c) => c.title)).toEqual(['Zzz hidden', 'Alpha match']);

    // Reload under same filter: moved card still visible in target.
    await page.reload();
    await page.waitForLoadState('networkidle');
    const refiltered = page.waitForResponse(
      (r) => r.request().method() === 'GET'
        && r.url().includes(`/boards/${board.boardId}/columns`)
        && r.url().includes('search=Alpha'),
    );
    await page.getByLabel('Search cards').fill('Alpha');
    await refiltered;
    await expect(page.locator(`[data-column-id="${board.targetId}"] [data-card-id="${sourceCard.id}"]`))
      .toHaveCount(1, { timeout: 10_000 });

    // Clearing filter reveals both cards in the target (hidden one was never moved).
    await page.getByRole('button', { name: 'Clear search' }).first().click();
    await expect(page.locator(`[data-column-id="${board.targetId}"] [data-card-id="${sourceCard.id}"]`))
      .toHaveCount(1, { timeout: 10_000 });
    await expect(page.locator(`[data-column-id="${board.targetId}"] [data-card-id="${hiddenCard.id}"]`))
      .toHaveCount(1, { timeout: 10_000 });

    assertNoErrors(monitoring);
  });
});
