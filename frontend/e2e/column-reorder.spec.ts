import { test, expect, type Page } from '@playwright/test';
import { E2E_API } from './api-base';

const TEST_EMAIL = 'e2e-column-reorder@test.local';
const TEST_PASSWORD = 'Test1234!';

test.describe('Column header count & reorder', () => {
  test.beforeAll(async ({ request }) => {
    const res = await request.post(`${E2E_API}/api/v1/auth/register`, {
      data: { email: TEST_EMAIL, password: TEST_PASSWORD },
    });
    if (res.status() !== 201 && res.status() !== 409) {
      throw new Error(`Failed to create test user: ${res.status()}`);
    }
  });

  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(TEST_EMAIL);
    await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForURL('/');
  });

  async function clearColumns(page: Page, boardId: number) {
    // New boards ship with three default columns; remove them so the fixture
    // owns the exact column set under test.
    for (const column of await apiColumns(page, boardId)) {
      const res = await page.request.delete(`${E2E_API}/api/v1/columns/${column.id}`);
      expect(res.ok()).toBeTruthy();
    }
  }

  async function setupBoard(page: Page, boardName: string) {
    const boardRes = await page.request.post(`${E2E_API}/api/v1/boards`, {
      data: { name: boardName },
    });
    expect(boardRes.ok()).toBeTruthy();
    const boardId = (await boardRes.json()).data.id as number;
    await clearColumns(page, boardId);

    const columns: Array<{ id: number; name: string; position: number }> = [];
    for (const name of ['Alpha', 'Beta', 'Gamma']) {
      const res = await page.request.post(`${E2E_API}/api/v1/boards/${boardId}/columns`, {
        data: { name },
      });
      expect(res.ok()).toBeTruthy();
      columns.push((await res.json()).data);
    }
    const cardRes = await page.request.post(`${E2E_API}/api/v1/cards`, {
      data: { title: 'Alpha card', column_id: columns[0].id, position: 0 },
    });
    expect(cardRes.ok()).toBeTruthy();
    return { boardId, columns };
  }

  async function apiColumnIds(page: Page, boardId: number): Promise<number[]> {
    const res = await page.request.get(`${E2E_API}/api/v1/boards/${boardId}/columns`);
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    return (body.data as Array<{ id: number; position: number }>).map((column) => column.id);
  }

  async function apiColumns(page: Page, boardId: number) {
    const res = await page.request.get(`${E2E_API}/api/v1/boards/${boardId}/columns`);
    expect(res.ok()).toBeTruthy();
    return (await res.json()).data as Array<{ id: number; name: string; position: number }>;
  }

  async function domColumnIds(page: Page): Promise<number[]> {
    return page.locator('[data-column-id]').evaluateAll((nodes) =>
      nodes.map((node) => Number(node.getAttribute('data-column-id'))),
    );
  }

  async function openBoard(page: Page, boardId: number) {
    await page.goto(`/board/${boardId}`);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-column-id]').first()).toBeVisible({ timeout: 10000 });
  }

  async function dragGrip(page: Page, fromIndex: number, toIndex: number) {
    const grip = page.getByTestId('column-drag-handle').nth(fromIndex);
    const fromBox = await grip.boundingBox();
    const targetBox = await page.locator('[data-column-id]').nth(toIndex).boundingBox();
    expect(fromBox).toBeTruthy();
    expect(targetBox).toBeTruthy();
    if (!fromBox || !targetBox) return;

    // Aim at the target's header strip, not its card list: nested card
    // sortables must not become the drop target of a column drag.
    await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(fromBox.x + fromBox.width / 2 + 5, fromBox.y + fromBox.height / 2 + 5, { steps: 5 });
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + 20, { steps: 20 });
    await page.mouse.up();
  }

  test('persists the new column order in the DB after a grip drag', async ({ page }) => {
    test.setTimeout(60000);
    const { boardId, columns } = await setupBoard(page, `Reorder ${Date.now()}`);
    const expectedInitial = columns.map((column) => column.id);
    await openBoard(page, boardId);
    expect(await domColumnIds(page)).toEqual(expectedInitial);

    const patches: Array<{ url: string; body: string | null }> = [];
    page.on('request', (request) => {
      if (request.method() === 'PATCH') {
        patches.push({ url: request.url(), body: request.postData() });
      }
    });
    // The DOM reorders optimistically BEFORE the PATCH settles — wait for the
    // response, otherwise the DB assertion races the write.
    const patchResponse = page.waitForResponse(
      (r) => r.request().method() === 'PATCH'
        && /\/api\/v1\/columns\/\d+$/.test(r.url())
        && r.status() === 200,
      { timeout: 15000 },
    );

    await dragGrip(page, 0, 2);
    expect((await patchResponse).ok()).toBeTruthy();
    const expectedFinal = [columns[1].id, columns[2].id, columns[0].id];
    await expect.poll(() => domColumnIds(page)).toEqual(expectedFinal);

    // Second API call BEFORE reload: the DB (not just the DOM) has the order.
    // Exactly one PATCH, carrying only the new position.
    expect(patches).toHaveLength(1);
    expect(JSON.parse(patches[0].body ?? '{}')).toEqual({ position: 2 });
    expect(await apiColumnIds(page, boardId)).toEqual(expectedFinal);

    await page.reload();
    await page.waitForLoadState('networkidle');
    expect(await domColumnIds(page)).toEqual(expectedFinal);
    const persisted = await apiColumns(page, boardId);
    expect(persisted.map((column) => column.id)).toEqual(expectedFinal);
    persisted.forEach((column, index) => expect(column.position).toBe(index));

    // No duplicate/ghost column wrappers after the settle refetch.
    expect(await page.locator('[data-column-id]').count()).toBe(3);
  });

  test('keyboard reorder announces moves, restores focus and persists', async ({ page }) => {
    test.setTimeout(60000);
    const { boardId, columns } = await setupBoard(page, `Reorder keyboard ${Date.now()}`);
    await openBoard(page, boardId);

    const grip = page.getByTestId('column-drag-handle').first();
    await grip.focus();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('dnd-keyboard-status')).toContainText('Picked up column Alpha');

    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('dnd-keyboard-status')).toContainText(
      'Column Alpha moved to position 2 of 3',
    );
    const patchResponse = page.waitForResponse(
      (r) => r.request().method() === 'PATCH'
        && /\/api\/v1\/columns\/\d+$/.test(r.url())
        && r.status() === 200,
      { timeout: 15000 },
    );
    await page.keyboard.press('Space');
    expect((await patchResponse).ok()).toBeTruthy();

    const expectedFinal = [columns[1].id, columns[0].id, columns[2].id];
    await expect.poll(() => domColumnIds(page)).toEqual(expectedFinal);
    expect(await apiColumnIds(page, boardId)).toEqual(expectedFinal);
    await expect(page.getByTestId('column-drag-handle').nth(1)).toBeFocused();
  });

  test('a no-op drop and Escape cancel issue no PATCH', async ({ page }) => {
    test.setTimeout(60000);
    const { boardId, columns } = await setupBoard(page, `Reorder noop ${Date.now()}`);
    await openBoard(page, boardId);
    const initial = columns.map((column) => column.id);

    const patches: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && /\/api\/v1\/columns\/\d+$/.test(request.url())) {
        patches.push(request.url());
      }
    });

    // Same-column drop: activate then release on the same grip.
    const grip = page.getByTestId('column-drag-handle').first();
    const box = await grip.boundingBox();
    expect(box).toBeTruthy();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 8, box.y + box.height / 2 + 8, { steps: 5 });
      await page.mouse.up();
    }
    await expect.poll(() => domColumnIds(page)).toEqual(initial);
    expect(patches).toHaveLength(0);

    // Escape mid-drag restores the original order and sends nothing.
    const gripBox = await grip.boundingBox();
    const targetBox = await page.locator('[data-column-id]').nth(2).boundingBox();
    expect(gripBox).toBeTruthy();
    expect(targetBox).toBeTruthy();
    if (gripBox && targetBox) {
      await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(gripBox.x + gripBox.width / 2 + 8, gripBox.y + gripBox.height / 2 + 8, { steps: 5 });
      await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + 20, { steps: 20 });
      await page.keyboard.press('Escape');
      await page.mouse.up();
    }
    await expect.poll(() => domColumnIds(page)).toEqual(initial);
    expect(patches).toHaveLength(0);
    expect(await apiColumnIds(page, boardId)).toEqual(initial);
  });

  test('dropping on Add Column or blank space cancels without a PATCH', async ({ page }) => {
    test.setTimeout(60000);
    const { boardId, columns } = await setupBoard(page, `Reorder outside ${Date.now()}`);
    await openBoard(page, boardId);
    const initial = columns.map((column) => column.id);

    const patches: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && /\/api\/v1\/columns\/\d+$/.test(request.url())) {
        patches.push(request.url());
      }
    });

    const grip = page.getByTestId('column-drag-handle').first();
    const addButton = page.getByRole('button', { name: 'Add Column' });
    const fromBox = await grip.boundingBox();
    const addBox = await addButton.boundingBox();
    expect(fromBox).toBeTruthy();
    expect(addBox).toBeTruthy();
    if (fromBox && addBox) {
      await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(fromBox.x + fromBox.width / 2 + 8, fromBox.y + fromBox.height / 2 + 8, { steps: 5 });
      await page.mouse.move(addBox.x + addBox.width / 2, addBox.y + addBox.height / 2, { steps: 20 });
      await page.mouse.up();
    }
    await expect.poll(() => domColumnIds(page)).toEqual(initial);
    expect(patches).toHaveLength(0);

    // Blank space above the board (in the page header) is outside every column.
    const secondGripBox = await grip.boundingBox();
    expect(secondGripBox).toBeTruthy();
    if (secondGripBox) {
      await page.mouse.move(secondGripBox.x + secondGripBox.width / 2, secondGripBox.y + secondGripBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(secondGripBox.x + secondGripBox.width / 2 + 8, secondGripBox.y + secondGripBox.height / 2 + 8, { steps: 5 });
      await page.mouse.move(20, 10, { steps: 20 });
      await page.mouse.up();
    }
    await expect.poll(() => domColumnIds(page)).toEqual(initial);
    expect(patches).toHaveLength(0);
    expect(await apiColumnIds(page, boardId)).toEqual(initial);
  });

  test('a failed PATCH rolls back the optimistic order and shows one error toast', async ({ page }) => {
    test.setTimeout(60000);
    const { boardId, columns } = await setupBoard(page, `Reorder failure ${Date.now()}`);
    await openBoard(page, boardId);
    const initial = columns.map((column) => column.id);

    await page.route('**/api/v1/columns/*', async (route) => {
      if (route.request().method() === 'PATCH') {
        await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' });
      } else {
        await route.continue();
      }
    });

    await dragGrip(page, 0, 2);
    await expect(page.getByTestId('toast-error')).toContainText('Failed to reorder columns');
    await expect.poll(() => domColumnIds(page)).toEqual(initial);
    expect(await apiColumnIds(page, boardId)).toEqual(initial);
  });

  test('the header shows authoritative counts and hides the grip with one column', async ({ page }) => {
    test.setTimeout(60000);
    const { boardId } = await setupBoard(page, `Counts ${Date.now()}`);
    const singleRes = await page.request.post(`${E2E_API}/api/v1/boards`, {
      data: { name: `Single ${Date.now()}` },
    });
    const singleBoardId = (await singleRes.json()).data.id as number;
    await clearColumns(page, singleBoardId);
    await page.request.post(`${E2E_API}/api/v1/boards/${singleBoardId}/columns`, { data: { name: 'Only' } });

    await openBoard(page, boardId);
    // Alpha has one embedded card: authoritative total_cards is 1.
    await expect(page.getByTestId('column-card-count').first().locator('[aria-hidden="true"]')).toHaveText('1');

    await page.getByLabel('Search cards').fill('nomatch');
    await expect.poll(async () => page.getByTestId('column-card-count').count()).toBe(0);
    await expect(page.getByText('0 matching cards')).toBeAttached();

    await openBoard(page, singleBoardId);
    await expect(page.locator('[data-column-id]')).toHaveCount(1);
    await expect(page.getByTestId('column-drag-handle')).toHaveCount(0);
  });
});
