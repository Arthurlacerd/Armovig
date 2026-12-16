import { expect, test } from '@playwright/test';
import { evidence, openSettings, setupAdmin } from './helpers';

test('layout utilizável no dispositivo', async ({ page }, testInfo) => {
  await setupAdmin(page);
  const project = testInfo.project.name;
  const menu = page.getByRole('button', { name: 'Menu' });
  if (project === 'desktop-responsivo') {
    await expect(menu).toBeHidden();
    await expect(
      page.getByRole('navigation', { name: undefined }).getByRole('link', { name: /Dashboard/ }),
    ).toBeVisible();
  } else {
    await expect(menu).toBeVisible();
    await menu.click();
    await expect(page.getByRole('link', { name: /Funcionários/ })).toBeVisible();
    await page.getByRole('link', { name: /Funcionários/ }).click();
    await expect(page.getByRole('heading', { name: 'Funcionários' })).toBeVisible();
  }
  // sem rolagem horizontal
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  await openSettings(page, 'Backup e restauração');
  await expect(page.getByRole('heading', { name: 'Exportar backup' })).toBeVisible();
  const overflow2 = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow2).toBeLessThanOrEqual(1);
  await evidence(page, `10-responsivo-${project}`);
});
