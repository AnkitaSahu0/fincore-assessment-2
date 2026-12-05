import { expect, test } from '@playwright/test';

test.describe('FinCore End-to-End Customer & Operations Journey', () => {
  test('customer demo login, wallet view, transfer, and ops invariant check', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText(/Digital Wallet, Ledger & Payment Processing Platform/i)).toBeVisible();

    // 1. Launch customer demo
    await page.getByRole('button', { name: /Launch Customer Demo/i }).click();
    await page.waitForURL('**/dashboard');
    await expect(page.getByText(/Customer Financial Overview/i)).toBeVisible();
    await expect(page.getByText(/Simulated Balance/i).first()).toBeVisible();

    // 2. Navigate to Transfers and execute an idempotent transfer
    await page.getByRole('link', { name: 'Transfers' }).click();
    await page.waitForURL('**/transfers');
    await page.getByRole('button', { name: /Execute Simulated Transfer/i }).click();
    await expect(page.getByText(/Transfer SETTLED/i)).toBeVisible();

    // 3. Sign out and open Operations Console as Ops Analyst
    await page.getByRole('button', { name: /Sign out/i }).click();
    await page.waitForURL('**/login');
    await page.goto('/');
    await page.getByRole('button', { name: /Open Ops & Risk Console/i }).click();
    await page.waitForURL('**/ops');
    await expect(page.getByText(/BALANCED \(0\.0000 VARIANCE\)/i)).toBeVisible();
  });
});
