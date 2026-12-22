import { expect, firefox, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { BoardElement } from '@aryno/types';

async function register(page: Page, label: string) {
  const email = `${label.toLowerCase()}-${crypto.randomUUID()}@example.test`;
  await page.goto('/register');
  await page.getByLabel('Name').fill(label);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('testing-dedicated-passphrase');
  const submit = async () => {
    const [response] = await Promise.all([
      page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/auth/sign-up/email'),
      page.getByRole('button', { name: 'Create account' }).click(),
    ]);
    return response;
  };
  let response = await submit();
  if (response.status() === 429) {
    const retryAfter = await response.headerValue('x-retry-after') ?? await response.headerValue('retry-after');
    const seconds = retryAfter === null ? NaN : Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      await Bun.sleep((Math.ceil(seconds) + 1) * 1000);
      response = await submit();
    }
  }
  expect(response.ok(), `Registration for ${label} returned HTTP ${response.status()}`).toBe(true);
  await expect(page).toHaveURL(/dashboard/);
  return email;
}
async function newBoard(page: Page) {
  await page.getByRole('button', { name: 'New whiteboard' }).last().click();
  await page.getByLabel('Whiteboard title').fill('Product map');
  await page.getByRole('button', { name: 'Create whiteboard' }).click();
  await expect(page.getByTestId('save-status')).toHaveText(/All changes saved/);
}
async function draw(page: Page, tool: string, x: number, y: number) {
  await page.getByRole('button', { name: tool, exact: true }).click();
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 112, y + 75, { steps: 12 }); await page.mouse.up();
}
async function invite(page: Page, target: Page, role: 'EDITOR' | 'VIEWER') {
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const toggle = page.getByRole('checkbox', { name: 'Allow invitation links' });
  if (!(await toggle.isChecked())) await toggle.click();
  await expect(toggle).toBeChecked();
  await page.getByLabel('Invitation role').selectOption(role);
  await page.getByRole('button', { name: 'Create invite link' }).click();
  const url = await page.getByRole('textbox', { name: 'Invitation link', exact: true }).inputValue();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await target.goto(url);
  await target.getByRole('button', { name: 'Join whiteboard' }).click();
  await expect(target.getByRole('textbox', { name: 'Whiteboard title' })).toHaveValue('Product map');
}
async function expectSharedShapeCount(page: Page, expected: number) {
  await page.getByTestId('canvas').click({ position: { x: 590, y: 560 } });
  const selectionCount = page.getByRole('complementary', { name: 'Element properties' })
    .getByText(`${expected} selected`, { exact: true });
  await expect.poll(async () => {
    await page.keyboard.press('Control+a');
    return selectionCount.isVisible();
  }, { timeout: 12000, message: `Expected to select ${expected} shapes on the shared whiteboard` }).toBe(true);
  await page.keyboard.press('Escape');
}

async function exportElements(page: Page) {
  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByLabel('Format').selectOption('json');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 12000 }),
    page.getByRole('button', { name: 'Download export' }).click(),
  ]);
  const file = await download.path();
  const data = await Bun.file(file).json() as { elements: BoardElement[] };
  return data.elements;
}

test('a guest can draw in the landing preview', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Give your ideas/ })).toBeVisible();
  if (process.env.SCREENSHOTS === '1') await page.screenshot({ path: 'docs/screenshots/landing.png', fullPage: true });
  await page.getByRole('button', { name: 'rectangle', exact: true }).click();
  await page.locator('.preview-canvas').click({ position: { x: 50, y: 45 } });
  await expect(page.locator('.preview-shape')).toHaveCount(1);
  await page.getByRole('button', { name: 'Reset preview' }).click();
  await expect(page.locator('.preview-shape')).toHaveCount(0);
});

test('the landing controls fit a small screen and appearance survives a reload', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Give your ideas/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Get started', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('link', { name: 'Open a board' })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Light mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Dark mode' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('an existing account can sign in with its password', async ({ page }) => {
  const email = await register(page, 'Returning');
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('testing-dedicated-passphrase');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);
});

test('a failed sign-in request reports the connection problem', async ({ page }) => {
  await page.route('**/api/auth/sign-in/email', (route) => route.abort('internetdisconnected'));
  await page.goto('/login');
  await page.getByLabel('Email').fill('offline@example.test');
  await page.getByLabel('Password', { exact: true }).fill('testing-dedicated-passphrase');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Could not reach ArynoDraw');
  await expect(page.getByRole('button', { name: 'Resend verification email' })).toHaveCount(0);
});

test('two browser users converge, undo, and reconnect after offline edits', async ({ page }) => {
  let peerBrowser: Browser | undefined;
  let context: BrowserContext | undefined;
  try {
    await test.step('Register the owner and create the whiteboard', async () => {
      await register(page, 'Alex');
      if (process.env.SCREENSHOTS === '1') await page.screenshot({ path: 'docs/screenshots/dashboard.png' });
      await newBoard(page);
    });
    const peer = await test.step('Register the editor in Firefox and join the whiteboard', async () => {
      peerBrowser = await firefox.launch();
      context = await peerBrowser.newContext({ viewport: { width: 1280, height: 800 } });
      context.setDefaultTimeout(12000);
      const editor = await context.newPage();
      await register(editor, 'Morgan');
      await invite(page, editor, 'EDITOR');
      await expect(editor.getByTestId('save-status')).toHaveText(/All changes saved/);
      return editor;
    });
    await test.step('Draw in both browsers and check that the shapes converge', async () => {
      await Promise.all([draw(page, 'Rectangle', 345, 235), draw(peer, 'Ellipse', 585, 300)]);
      await expect(page.getByTestId('save-status')).toHaveText(/All changes saved/);
      await expect(peer.getByTestId('save-status')).toHaveText(/All changes saved/);
      await Promise.all([expectSharedShapeCount(page, 2), expectSharedShapeCount(peer, 2)]);
      if (process.env.SCREENSHOTS === '1') await page.screenshot({ path: 'docs/screenshots/editor.png' });
    });
    await test.step('Move, undo, redo, and resize the rectangle', async () => {
      await page.mouse.move(380, 275); await page.mouse.down(); await page.mouse.move(431, 308, { steps: 8 }); await page.mouse.up();
      await expect(page.getByTestId('save-status')).toHaveText(/All changes saved/);
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect(page.getByTestId('save-status')).toHaveText(/All changes saved/);
      await page.getByRole('button', { name: 'Redo', exact: true }).click();
      await expect(page.getByTestId('save-status')).toHaveText(/All changes saved/);
      const moved = (await exportElements(page)).find((item) => item.type === 'rectangle')!;
      await page.mouse.click(moved.x + moved.width / 2, moved.y + moved.height / 2);
      await page.mouse.move(moved.x + moved.width, moved.y + moved.height);
      await page.mouse.down();
      await page.mouse.move(moved.x + moved.width + 40, moved.y + moved.height + 22, { steps: 8 });
      await page.mouse.up();
      await expect.poll(async () => {
        const updated = (await exportElements(page)).find((item) => item.type === 'rectangle');
        return updated?.width ?? 0;
      }).toBeGreaterThan(moved.width);
    });
    await test.step('Reconnect the offline editor and compare both exports', async () => {
      await peer.context().setOffline(true);
      await expect(peer.getByTestId('save-status')).toContainText('Offline');
      await draw(peer, 'Diamond', 700, 450);
      await peer.context().setOffline(false);
      await expect(peer.getByTestId('save-status')).toHaveText(/All changes saved/);
      await Promise.all([expectSharedShapeCount(page, 3), expectSharedShapeCount(peer, 3)]);
      const [left, right] = await Promise.all([exportElements(page), exportElements(peer)]);
      expect(left).toEqual(right);
      expect(left.map((element) => element.type).sort()).toEqual(['diamond', 'ellipse', 'rectangle']);
      expect(left.find((element) => element.type === 'rectangle')?.x).toBeGreaterThan(345);
    });
    await test.step('Change the editor to a viewer and check drawing is disabled', async () => {
      await page.getByRole('button', { name: 'Share', exact: true }).click();
      await page.getByLabel('Role for Morgan').selectOption('VIEWER');
      await expect(peer.getByTestId('save-status')).toContainText('View only');
      await expect(peer.getByRole('button', { name: 'Rectangle', exact: true })).toBeDisabled();
    });
  } finally { await context?.close(); await peerBrowser?.close(); }
});
