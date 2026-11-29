import { test, expect, type Page } from '@playwright/test';
import { E2E_API } from './api-base';

const TEST_EMAIL = 'e2e-scrollbars@test.local';
const TEST_PASSWORD = 'Test1234!';

async function seedBoard(page: Page, name: string, columnCount: number) {
  const res = await page.request.post(`${E2E_API}/api/v1/boards`, { data: { name } });
  expect(res.ok()).toBeTruthy();
  const boardId = (await res.json()).data.id as number;
  const existing = await (await page.request.get(`${E2E_API}/api/v1/boards/${boardId}/columns`)).json();
  for (const column of existing.data) {
    await page.request.delete(`${E2E_API}/api/v1/columns/${column.id}`);
  }
  for (let i = 0; i < columnCount; i += 1) {
    const created = await page.request.post(`${E2E_API}/api/v1/boards/${boardId}/columns`, {
      data: { name: `Column ${i + 1}` },
    });
    const columnId = (await created.json()).data.id;
    for (let c = 0; c < 3; c += 1) {
      await page.request.post(`${E2E_API}/api/v1/cards`, {
        data: { title: `Card ${i + 1}-${c + 1}`, column_id: columnId, position: c },
      });
    }
  }
  return boardId;
}

/** Only the board scroller may own horizontal overflow — never the document. */
async function assertSingleHorizontalScroller(page: Page) {
  await expect.poll(async () => page.evaluate(() => {
    const doc = document.documentElement;
    const scrollers = Array.from(document.querySelectorAll('*')).filter((el) => {
      const overflowX = getComputedStyle(el).overflowX;
      return el.scrollWidth > el.clientWidth + 1 && (overflowX === 'auto' || overflowX === 'scroll');
    });
    return {
      docOverflow: doc.scrollWidth - doc.clientWidth,
      docVerticalOverflow: doc.scrollHeight - doc.clientHeight,
      scrollerTestIds: scrollers.map((el) => el.getAttribute('data-testid') ?? el.tagName),
      boardScrolls: (() => {
        const board = document.querySelector('[data-testid="board-scroll-container"]');
        return !!board && board.scrollWidth > board.clientWidth + 1;
      })(),
    };
  })).toEqual({
    docOverflow: 0,
    docVerticalOverflow: 0,
    scrollerTestIds: ['board-scroll-container'],
    boardScrolls: true,
  });
}

test.describe('Board view scrollbars', () => {
  test.beforeAll(async ({ request }) => {
    const res = await request.post(`${E2E_API}/api/v1/auth/register`, {
      data: { email: TEST_EMAIL, password: TEST_PASSWORD },
    });
    if (res.status() !== 201 && res.status() !== 409) {
      throw new Error(`Failed to create test user: ${res.status()}`);
    }
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1800, height: 900 });
    await page.goto('/login');
    await page.getByLabel('Email').fill(TEST_EMAIL);
    await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForURL('/');
  });

  test('many columns produce one horizontal scroller, no document scrollbars', async ({ page }) => {
    test.setTimeout(60000);
    const boardId = await seedBoard(page, `Scrollbars many ${Date.now()}`, 8);
    await page.goto(`/board/${boardId}`);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-column-id]').first()).toBeVisible({ timeout: 10000 });
    await assertSingleHorizontalScroller(page);
  });

  test('tall columns at a short viewport keep vertical scrolling inside the board', async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: 1800, height: 640 });
    const boardId = await seedBoard(page, `Scrollbars tall ${Date.now()}`, 8);
    await page.goto(`/board/${boardId}`);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-column-id]').first()).toBeVisible({ timeout: 10000 });
    await assertSingleHorizontalScroller(page);
  });

  test('filtered board with many columns does not add document scrollbars', async ({ page }) => {
    test.setTimeout(60000);
    const boardId = await seedBoard(page, `Scrollbars filtered ${Date.now()}`, 8);
    await page.goto(`/board/${boardId}`);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-column-id]').first()).toBeVisible({ timeout: 10000 });
    await page.getByLabel('Search cards').fill('Card');
    await expect.poll(async () => page.getByTestId('column-card-count').count()).toBe(8);
    await assertSingleHorizontalScroller(page);
  });
});
