import { closeSync, mkdtempSync, openSync, readFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import {
  ADMIN_NAME,
  BACKUP_PASSWORD,
  evidence,
  EVIDENCE_DIR_HARDENING,
  login,
  openSettings,
  setupAdmin,
} from './helpers';

/** Diretório com caminho ASCII simples (o seletor de arquivos do navegador não lida bem com acentos no caminho). */
function downloadDir(): string {
  return mkdtempSync(join(tmpdir(), 'armovig-e2e-'));
}

async function exportBackup(
  page: Page,
  outDir: string,
  buttonName = 'Exportar backup cifrado',
  scope: Page | Locator = page,
): Promise<string> {
  await scope.getByLabel('Senha do backup', { exact: true }).fill(BACKUP_PASSWORD);
  await scope.getByLabel('Confirmar senha do backup').fill(BACKUP_PASSWORD);
  const downloadPromise = page.waitForEvent('download');
  await scope.getByRole('button', { name: buttonName }).click();
  const download = await downloadPromise;
  const file = `${outDir}/${download.suggestedFilename()}`;
  await download.saveAs(file);
  return file;
}

async function openBackupFile(page: Page | Locator, file: string) {
  await page.getByLabel('Selecione o arquivo .armovig-backup').setInputFiles(file);
  await expect(page.getByText('AES-256-GCM · PBKDF2-SHA256')).toBeVisible();
  await page.getByLabel('Senha do backup', { exact: true }).fill(BACKUP_PASSWORD);
  await page.getByRole('button', { name: 'Abrir e verificar backup' }).click();
  await expect(page.getByText('Backup íntegro')).toBeVisible();
}

/** Fecha o aviso "pronto para uso offline", se estiver na tela, para não cobrir a evidência. */
async function dismissToast(page: Page) {
  const close = page.getByRole('button', { name: 'Fechar' });
  if (await close.isVisible()) await close.click();
}

test('backup cifrado: exportar e restaurar em outro dispositivo (perfil limpo) — B9', async ({
  page,
  browser,
}) => {
  const dir = downloadDir();
  await setupAdmin(page);
  await openSettings(page, 'Backup e restauração');
  const file = await exportBackup(page, dir);
  await expect(page.getByText('Backup exportado', { exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Exportação' })).toBeVisible();
  await evidence(page, '07-backup-exportado');

  // o arquivo não contém dados em claro
  const content = readFileSync(file, 'utf8');
  expect(content).not.toContain(ADMIN_NAME);
  expect(JSON.parse(content).header.cipher.name).toBe('AES-GCM');

  // senha errada é recusada
  const fresh = await browser.newContext();
  const other = await fresh.newPage();
  await other.goto('/');
  await other.getByRole('button', { name: 'Restaurar de um backup' }).click();
  await other.getByLabel('Selecione o arquivo .armovig-backup').setInputFiles(file);
  await other.getByLabel('Senha do backup', { exact: true }).fill('senha errada do backup');
  await other.getByRole('button', { name: 'Abrir e verificar backup' }).click();
  await expect(other.getByText(/senha incorreta ou arquivo alterado/)).toBeVisible();

  // senha correta → resumo → confirmação → login com a senha original
  await other.getByLabel('Senha do backup', { exact: true }).fill(BACKUP_PASSWORD);
  await other.getByRole('button', { name: 'Abrir e verificar backup' }).click();
  await expect(other.getByText('Backup íntegro')).toBeVisible();
  await expect(other.getByText(`Administrador no backup: ${ADMIN_NAME}`)).toBeVisible();
  await other.getByLabel('Digite RESTAURAR').fill('RESTAURAR');
  await evidence(other, '08-restauracao-confirmacao');
  await other.getByRole('button', { name: 'Restaurar backup' }).click();
  await login(other);
  await openSettings(other, 'Auditoria');
  await expect(other.getByRole('cell', { name: 'backup.restaurado' })).toBeVisible();
  // a fotografia do backup é anterior ao registro da própria exportação
  await expect(other.getByRole('cell', { name: 'instalacao.concluida' })).toBeVisible();
  await other.getByRole('button', { name: 'Verificar integridade' }).click();
  await expect(other.getByText('Cadeia íntegra')).toBeVisible();
  await fresh.close();
});

test('restaurar sobre dados existentes exige backup do estado atual e confirmação', async ({
  page,
  browser,
}) => {
  const dir = downloadDir();
  // origem
  await setupAdmin(page);
  await openSettings(page, 'Backup e restauração');
  const file = await exportBackup(page, dir);

  // destino com outra instalação
  const ctx = await browser.newContext({ acceptDownloads: true });
  const target = await ctx.newPage();
  await setupAdmin(target, 'Outro Gestor', 'senha do outro gestor');
  await openSettings(target, 'Backup e restauração');
  await target.getByRole('button', { name: 'Iniciar restauração' }).click();
  const wizard = target.getByRole('region', { name: 'Restaurar backup' });
  await openBackupFile(wizard, file);
  await expect(wizard.getByText('3. Backup do estado atual (obrigatório)')).toBeVisible();
  await expect(wizard.getByRole('button', { name: 'Restaurar backup' })).toHaveCount(0);

  const safety = await exportBackup(target, dir, 'Exportar backup do estado atual', wizard);
  expect(readFileSync(safety, 'utf8')).toContain('armovig-backup');
  await wizard.getByLabel('Digite RESTAURAR').fill('restaurar');
  await wizard.getByRole('button', { name: 'Restaurar backup' }).click();

  await expect(
    target.getByText('Backup restaurado. Entre com a senha que estava vigente no backup.'),
  ).toBeVisible();
  await login(target);
  await expect(target.getByText(ADMIN_NAME)).toBeVisible();
  await ctx.close();
});

test('0.1.1: arquivo acima de 64 MiB é recusado e a auditoria confere com um backup', async ({
  page,
}) => {
  const dir = downloadDir();
  await setupAdmin(page);
  await openSettings(page, 'Backup e restauração');
  const file = await exportBackup(page, dir);

  // Arquivo de 65 MiB: recusado pelo tamanho, sem leitura do conteúdo.
  const huge = join(dir, 'grande.armovig-backup');
  const fd = openSync(huge, 'w');
  writeSync(fd, Buffer.alloc(1), 0, 1, 65 * 1024 * 1024 - 1);
  closeSync(fd);
  await page.getByRole('button', { name: 'Iniciar restauração' }).click();
  const wizard = page.getByRole('region', { name: 'Restaurar backup' });
  await wizard.getByLabel('Selecione o arquivo .armovig-backup').setInputFiles(huge);
  await expect(wizard.getByText(/mais de 64 MiB/)).toBeVisible();
  await expect(wizard.getByLabel('Selecione o arquivo .armovig-backup')).toBeEnabled();
  await dismissToast(page);
  await evidence(page, '01-arquivo-acima-do-limite', EVIDENCE_DIR_HARDENING);

  // Conferência externa da auditoria contra o backup exportado.
  await openSettings(page, 'Auditoria');
  await page.getByRole('button', { name: 'Verificar integridade' }).click();
  await expect(page.getByText('Cadeia íntegra')).toBeVisible();
  await expect(page.getByText(/Último registro: nº \d+/).first()).toBeVisible();
  await page.getByLabel('Arquivo de backup').setInputFiles(file);
  await page.getByLabel('Senha do backup para conferência').fill(BACKUP_PASSWORD);
  await page.getByRole('button', { name: 'Conferir trilha' }).click();
  await expect(page.getByText('Trilha confere com o backup')).toBeVisible();
  await dismissToast(page);
  await page
    .getByText('Trilha confere com o backup')
    .evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await evidence(page, '02-auditoria-confere-com-backup', EVIDENCE_DIR_HARDENING);
});
