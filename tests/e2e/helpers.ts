import { mkdirSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

export const ADMIN_NAME = 'Gestor E2E';
export const ADMIN_PASSWORD = 'senha administrativa e2e';
export const BACKUP_PASSWORD = 'senha do backup e2e 2026';
export const EVIDENCE_DIR = 'docs/evidencias/fase1';

/** Configuração inicial completa; devolve a chave de recuperação exibida. */
export async function setupAdmin(
  page: Page,
  name = ADMIN_NAME,
  password = ADMIN_PASSWORD,
  captureEvidence = false,
): Promise<string> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Configuração inicial' })).toBeVisible();
  await page.getByLabel('Nome do administrador').fill(name);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByLabel('Confirmar senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Continuar' }).click();
  const keyBox = page.getByTestId('recovery-key');
  await expect(keyBox).toBeVisible();
  const recoveryKey = (await keyBox.textContent())!.trim();
  expect(recoveryKey).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
  if (captureEvidence) await evidence(page, '02-chave-de-recuperacao');
  await page.getByText('Guardei a chave de recuperação').click();
  await page.getByRole('button', { name: 'Concluir configuração' }).click();
  await expectInsideApp(page);
  return recoveryKey;
}

export async function expectInsideApp(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Bloquear' })).toBeVisible();
}

export async function login(page: Page, password = ADMIN_PASSWORD): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expectInsideApp(page);
}

export async function openSettings(page: Page, tab: string): Promise<void> {
  const menu = page.getByRole('button', { name: 'Menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('link', { name: 'Configurações' }).click();
  await page.getByRole('link', { name: tab }).click();
}

/** Evidências do fortalecimento 0.1.1 (revisão de homologação). */
export const EVIDENCE_DIR_HARDENING = 'docs/evidencias/v0.1.1';

export async function evidence(page: Page, name: string, dir = EVIDENCE_DIR): Promise<void> {
  mkdirSync(dir, { recursive: true });
  await page.waitForTimeout(350); // fim das transições (menu lateral)
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: false });
}
