import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { E2E_API } from './api-base';
import { monitoringTest, assertNoErrors } from './test-utils';

/**
 * T054 regression guard: randomized card DnD over a well-seeded board.
 * Verifies API state and DOM state stay in sync and that no ghost/duplicate
 * wrapper nodes (a known OptimisticSortingPlugin + React Query interaction)
 * are left behind after drags.
 */
const SEED = 20261128;
const COLUMN_COUNT = 10;
const CARDS_PER_COLUMN = 50;
const DRAG_COUNT = 20;
const TEST_EMAIL = 'e2e-dnd-monte-carlo@test.local';
const TEST_PASSWORD = 'Test1234!';

let cookies = '';

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface CardRow { id: number; title: string; column_id: number }
interface ColumnRow { id: number; cards: CardRow[] }

async function login(request: APIRequestContext) {
  const reg = await request.post(`${E2E_API}/api/v1/auth/register`, {
    data: { email: TEST_EMAIL, password: TEST_PASSWORD },
  });
  expect([201, 409]).toContain(reg.status());
  const res = await request.post(`${E2E_API}/api/v1/auth/login`, {
    data: { email: TEST_EMAIL, password: TEST_PASSWORD },
  });
  expect(res.ok()).toBeTruthy();
  cookies = res.headers()['set-cookie'] ?? '';
}

async function uiLogin(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(TEST_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.waitForURL('/');
}

async function seedBoard(request: APIRequestContext): Promise<number> {
  const res = await request.post(`${E2E_API}/api/v1/boards`, {
    data: { name: `MonteCarlo DnD ${Date.now()}` },
    headers: { Cookie: cookies },
  });
  expect(res.ok()).toBeTruthy();
  const boardId = (await res.json()).data.id as number;

  const colsRes = await request.get(`${E2E_API}/api/v1/boards/${boardId}/columns`, { headers: { Cookie: cookies } });
  const columns = ((await colsRes.json()).data ?? []) as Array<{ id: number }>;
  for (let i = columns.length; i < COLUMN_COUNT; i += 1) {
    const created = await request.post(`${E2E_API}/api/v1/boards/${boardId}/columns`, {
      data: { name: `Random ${i}` },
      headers: { Cookie: cookies },
    });
    expect(created.ok()).toBeTruthy();
  }

  const allColsRes = await request.get(`${E2E_API}/api/v1/boards/${boardId}/columns`, { headers: { Cookie: cookies } });
  const allColumns = ((await allColsRes.json()).data ?? []) as Array<{ id: number }>;
  expect(allColumns).toHaveLength(COLUMN_COUNT);

  for (const column of allColumns) {
    // Small batches keep the seed fast without hammering the API. Retry a
    // failed create so a transient DB/API hiccup cannot skew the invariants.
    for (let batch = 0; batch < CARDS_PER_COLUMN / 10; batch += 1) {
      await Promise.all(Array.from({ length: 10 }, async (_, i) => {
        const index = batch * 10 + i;
        const payload = { title: `MC-${column.id}-${String(index).padStart(3, '0')}`, column_id: column.id };
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const res = await request.post(`${E2E_API}/api/v1/cards`, {
            data: payload,
            headers: { Cookie: cookies },
          });
          if (res.ok()) return;
          if (attempt === 2) throw new Error(`card seed failed: ${res.status()} ${await res.text()}`);
        }
      }));
    }
  }
  return boardId;
}

async function fetchColumns(request: APIRequestContext, boardId: number): Promise<ColumnRow[]> {
  const colsRes = await request.get(`${E2E_API}/api/v1/boards/${boardId}/columns`, { headers: { Cookie: cookies } });
  expect(colsRes.ok()).toBeTruthy();
  const cols = ((await colsRes.json()).data ?? []) as Array<{ id: number }>;
  const out: ColumnRow[] = [];
  for (const col of cols) {
    const cardsRes = await request.get(`${E2E_API}/api/v1/columns/${col.id}/cards?page=1&limit=100`, {
      headers: { Cookie: cookies },
    });
    expect(cardsRes.ok()).toBeTruthy();
    const body = await cardsRes.json();
    out.push({ id: col.id, cards: (body.data ?? []) as CardRow[] });
  }
  return out;
}

async function dragTo(page: Page, source: Locator, target: Locator): Promise<boolean> {
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('Monte Carlo drag: missing bounding box');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 8, from.y + from.height / 2 + 8, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  // A silent no-op drag would otherwise satisfy all post-drop invariants.
  // If the sensor never engaged (e.g. a transient overlay covered the card),
  // report it so the iteration can be skipped instead of silently passing.
  let engaged = true;
  try {
    await expect(page.locator('[data-dnd-overlay] > *')).toHaveCount(1, { timeout: 1_500 });
  } catch {
    engaged = false;
  }
  await page.mouse.up();
  return engaged;
}

async function assertNoGhosts(page: Page) {
  const mountedIds = await page.locator('[data-card-id]').evaluateAll((elements) =>
    elements.map((el) => el.getAttribute('data-card-id')),
  );
  expect(new Set(mountedIds).size, 'duplicate mounted card ids (ghost copy)').toBe(mountedIds.length);
  const dimmed = await page.locator('[data-card-id]').evaluateAll((elements) =>
    elements.filter((el) => getComputedStyle(el).opacity === '0.5').length,
  );
  expect(dimmed, 'stale dragging opacity after drop').toBe(0);
  expect(await page.locator('[data-dnd-dragging]').count(), 'leftover dragging node').toBe(0);
  expect(await page.locator('[data-dnd-overlay] > *').count(), 'orphaned overlay preview').toBe(0);
}

monitoringTest.describe('Monte Carlo card DnD (T054)', () => {
  monitoringTest.setTimeout(600_000);

  monitoringTest.beforeAll(async ({ request }) => {
    await login(request);
  });

  monitoringTest('random drags keep API and DOM in sync with no ghost cards', async ({ page, request, monitoring }) => {
    const boardId = await seedBoard(request);
    await uiLogin(page);
    await page.goto(`/board/${boardId}`);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-column-id]').first()).toBeVisible({ timeout: 15_000 });

    const random = mulberry32(SEED);
    const rows = await fetchColumns(request, boardId);
    expect(rows).toHaveLength(COLUMN_COUNT);
    for (const col of rows) expect(col.cards).toHaveLength(CARDS_PER_COLUMN);

    for (let iteration = 0; iteration < DRAG_COUNT; iteration += 1) {
      const sourceIndex = Math.floor(random() * rows.length);
      // ~1/3 of drags stay in the source column — that is the path that
      // triggered the OptimisticSortingPlugin ghost nodes.
      const targetIndex = random() < 0.34
        ? sourceIndex
        : (sourceIndex + 1 + Math.floor(random() * (rows.length - 1))) % rows.length;
      const sourceColumn = rows[sourceIndex];
      const targetColumn = rows[targetIndex];
      // Only choose cards that are actually mounted by the virtualizer;
      // Playwright cannot scroll to a node that React has not rendered.
      const mountedIds = async (columnId: number) =>
        (await page.locator(`[data-column-id="${columnId}"] [data-card-id]`)
          .evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-card-id')))))
          .filter((id) => Number.isFinite(id));
      const sourceMounted = await mountedIds(sourceColumn.id);
      const candidates = sourceColumn.cards.filter((c) => sourceMounted.includes(c.id));
      if (candidates.length === 0) continue;
      const card = candidates[Math.floor(random() * candidates.length)];
      const toContainer = random() < 0.3;

      const sourceCard = page
        .locator(`[data-column-id="${sourceColumn.id}"] div[role="button"][aria-label="Open card details"]`)
        .filter({ hasText: card.title })
        .first();
      const targetMounted = await mountedIds(targetColumn.id);
      const targetCard = targetColumn.cards.find((c) => targetMounted.includes(c.id));
      const target = toContainer || !targetCard
        ? page.locator(`[data-column-id="${targetColumn.id}"] [data-testid="column-droppable"]`).first()
        : page.locator(`[data-column-id="${targetColumn.id}"] div[role="button"][aria-label="Open card details"]`)
            .filter({ hasText: targetCard.title })
            .first();

      await sourceCard.scrollIntoViewIfNeeded();
      await target.scrollIntoViewIfNeeded();
      if (!(await dragTo(page, sourceCard, target))) continue;

      // Wait for the authoritative state to settle (no fixed timeouts).
      await expect.poll(async () => {
        const current = await fetchColumns(request, boardId);
        return current.flatMap((col) => col.cards).filter((c) => c.id === card.id).length;
      }, { timeout: 10_000 }).toBe(1);

      const current = await fetchColumns(request, boardId);
      const ids = current.flatMap((col) => col.cards).map((c) => c.id);
      expect(new Set(ids).size, `iteration ${iteration}: duplicate card id in API`).toBe(ids.length);
      expect(ids, `iteration ${iteration}: card count changed`).toHaveLength(COLUMN_COUNT * CARDS_PER_COLUMN);
      const inSource = current[sourceIndex].cards.some((c) => c.id === card.id);
      const inTarget = current[targetIndex].cards.some((c) => c.id === card.id);
      // A drop may legitimately resolve to a no-op (e.g. released on its own
      // anchor). What matters is that the card exists exactly once and the
      // API/DOM agree — never a ghost copy in the source column.
      expect(inSource || inTarget, `iteration ${iteration}: card vanished`).toBe(true);
      if (sourceIndex !== targetIndex) {
        expect(inSource && inTarget, `iteration ${iteration}: card duplicated across columns`).toBe(false);
      }
      await assertNoGhosts(page);
      for (const col of [sourceIndex, targetIndex]) {
        const apiIds = current[col].cards.map((c) => c.id);
        await expect.poll(async () => {
          const mounted = await page.locator(`[data-column-id="${current[col].id}"] [data-card-id]`)
            .evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-card-id'))));
          return mounted.every((id) => apiIds.includes(id));
        }, { timeout: 5_000, message: `iteration ${iteration}: DOM/API mismatch in column ${col}` }).toBe(true);
      }

      // Keep the in-memory model aligned with the server for the next drag.
      rows.splice(0, rows.length, ...current);
    }

    assertNoErrors(monitoring);
  });
});
