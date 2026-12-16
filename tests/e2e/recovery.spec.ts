import { expect, test } from '@playwright/test';
import { evidence, expectInsideApp, login, openSettings, setupAdmin } from './helpers';

test('recuperação de acesso com a chave preserva os dados e emite nova chave (B8)', async ({
  page,
}) => {
  const oldKey = await setupAdmin(page);
  await page.getByRole('button', { name: 'Bloquear' }).click();

  await page.getByRole('button', { name: /Esqueci a senha/ }).click();
  await page.getByLabel('Chave de recuperação').fill(oldKey.toLowerCase().replace(/-/g, ' '));
  await page.getByLabel('Nova senha', { exact: true }).fill('senha nova depois da perda');
  await page.getByLabel('Confirmar nova senha').fill('senha nova depois da perda');
  await evidence(page, '04-recuperacao-de-acesso');
  await page.getByRole('button', { name: 'Recuperar acesso' }).click();

  const newKey = (await page.getByTestId('recovery-key').textContent())!.trim();
  expect(newKey).not.toBe(oldKey);
  await page.getByText('Guardei a chave de recuperação').click();
  await page.getByRole('button', { name: 'Concluir recuperação' }).click();
  await expectInsideApp(page);

  // dados preservados: a trilha de auditoria anterior continua lá e íntegra
  await openSettings(page, 'Auditoria');
  await expect(page.getByRole('cell', { name: 'instalacao.concluida' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'auth.recuperacao.usada' })).toBeVisible();
  await page.getByRole('button', { name: 'Verificar integridade' }).click();
  await expect(page.getByText('Cadeia íntegra')).toBeVisible();
  await evidence(page, '05-auditoria-integra');

  // a chave antiga não funciona mais; a nova senha sim
  await page.getByRole('button', { name: 'Bloquear' }).click();
  await page.getByRole('button', { name: /Esqueci a senha/ }).click();
  await page.getByLabel('Chave de recuperação').fill(oldKey);
  await page.getByLabel('Nova senha', { exact: true }).fill('mais uma senha qualquer');
  await page.getByLabel('Confirmar nova senha').fill('mais uma senha qualquer');
  await page.getByRole('button', { name: 'Recuperar acesso' }).click();
  await expect(page.getByText('Chave de recuperação inválida ou incorreta.')).toBeVisible();
  await page.getByRole('button', { name: 'Voltar para o login' }).click();
  await login(page, 'senha nova depois da perda');
});
