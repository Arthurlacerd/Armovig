import { expect, test } from '@playwright/test';
import { evidence, expectInsideApp, login, openSettings, setupAdmin } from './helpers';

test('aplicativo abre, autentica e grava dados sem internet', async ({ page, context }) => {
  await setupAdmin(page);
  // aguarda o service worker instalar (app shell pré-cacheado) e passar a controlar a página
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await login(page);
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await login(page);
  await expect(page.getByTestId('connectivity')).toHaveText('Offline — operando localmente');

  // escrita local offline: configuração + auditoria
  await openSettings(page, 'Segurança');
  await page.getByLabel('Minutos sem atividade').fill('15');
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Tempo de bloqueio atualizado.')).toBeVisible();
  await evidence(page, '09-offline-operando');

  // navegação entre áreas sem rede
  await page.getByRole('link', { name: /Funcionários/ }).click();
  await expect(page.getByRole('heading', { name: 'Funcionários' })).toBeVisible();

  // após recarregar ainda offline, o dado gravado persiste
  await page.reload();
  await login(page);
  await openSettings(page, 'Segurança');
  await expect(page.getByLabel('Minutos sem atividade')).toHaveValue('15');
  await openSettings(page, 'Auditoria');
  await expect(page.getByRole('cell', { name: 'configuracoes.alteradas' })).toBeVisible();

  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.reload();
  await login(page);
  expect(requests.every((u) => u.startsWith('http://localhost'))).toBe(true);
  await context.setOffline(false);
  await expectInsideApp(page);
});
