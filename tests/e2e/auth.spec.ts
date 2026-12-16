import { expect, test } from '@playwright/test';
import {
  ADMIN_NAME,
  ADMIN_PASSWORD,
  evidence,
  expectInsideApp,
  login,
  openSettings,
  setupAdmin,
} from './helpers';

test('configuração inicial, login, senha incorreta e bloqueio manual', async ({ page }) => {
  await page.goto('/');
  await evidence(page, '01-configuracao-inicial');
  await setupAdmin(page, undefined, undefined, true);
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText(ADMIN_NAME)).toBeVisible();
  await evidence(page, '03-aplicativo-autenticado');

  // recarregar exige autenticação: chaves só existem em memória
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await page.getByLabel('Senha', { exact: true }).fill('senha errada qualquer');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Senha incorreta.' })).toBeVisible();
  await login(page);

  await page.getByRole('button', { name: 'Bloquear' }).click();
  await expect(page.getByText('Sessão bloqueada.')).toBeVisible();
  await login(page);
  await expectInsideApp(page);
});

test('troca de senha', async ({ page }) => {
  await setupAdmin(page);
  await openSettings(page, 'Segurança');
  await page.getByLabel('Senha atual').first().fill(ADMIN_PASSWORD);
  await page.getByLabel('Nova senha', { exact: true }).fill('outra senha bem longa');
  await page.getByLabel('Confirmar nova senha').fill('outra senha bem longa');
  await page.getByRole('button', { name: 'Alterar senha' }).click();
  await expect(page.getByText('Senha alterada.')).toBeVisible();
  await page.getByRole('button', { name: 'Bloquear' }).click();
  await login(page, 'outra senha bem longa');
});

test('bloqueio por inatividade', async ({ page }) => {
  await page.clock.install();
  await setupAdmin(page);
  await openSettings(page, 'Segurança');
  await page.getByLabel('Minutos sem atividade').fill('1');
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Tempo de bloqueio atualizado.')).toBeVisible();
  await page.clock.fastForward('01:10');
  await expect(page.getByText('Sessão bloqueada por inatividade.')).toBeVisible();
  await evidence(page, '06-bloqueio-por-inatividade');
  await login(page);
});

test('uma única aba ativa por vez', async ({ page, context }) => {
  await setupAdmin(page);
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.getByText('O ARMOVIG já está aberto em outra aba ou janela')).toBeVisible();
});
