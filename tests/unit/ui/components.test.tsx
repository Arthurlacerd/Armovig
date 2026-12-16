// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServicesContext } from '../../../src/app/ServicesContext';
import { SessionProvider, useSession } from '../../../src/app/SessionContext';
import type { AppServices } from '../../../src/infra/app/appServices';
import type { Session } from '../../../src/infra/auth/authService';
import { RecoveryKeyPanel } from '../../../src/ui/components/RecoveryKeyPanel';

afterEach(cleanup);

describe('RecoveryKeyPanel', () => {
  it('só permite concluir depois de o usuário declarar que guardou a chave', () => {
    const onConfirm = vi.fn();
    render(
      <RecoveryKeyPanel recoveryKey="AAAA-BBBB" onConfirm={onConfirm} confirmLabel="Concluir" />,
    );
    const button = screen.getByRole('button', { name: 'Concluir' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});

describe('SessionProvider', () => {
  function fakeServices(minutes: number) {
    return {
      settings: {
        get: vi.fn().mockResolvedValue({ inactivityLockMinutes: minutes, backupReminderDays: 7 }),
      },
      auth: { recordLock: vi.fn().mockResolvedValue(undefined) },
    } as unknown as AppServices;
  }
  const session = { adminName: 'Gestor', startedAt: '', keys: {} } as unknown as Session;

  function Probe() {
    const { session: s, start, lastLockReason } = useSession();
    return (
      <div>
        <span data-testid="state">{s ? 'aberta' : `fechada:${lastLockReason ?? ''}`}</span>
        <button onClick={() => start(session)}>iniciar</button>
      </div>
    );
  }

  it('bloqueia por inatividade e descarta a sessão; atividade adia o bloqueio', async () => {
    vi.useFakeTimers();
    const services = fakeServices(1);
    render(
      <ServicesContext.Provider value={services}>
        <SessionProvider>
          <Probe />
        </SessionProvider>
      </ServicesContext.Provider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByText('iniciar'));
      await Promise.resolve();
    });
    expect(screen.getByTestId('state').textContent).toBe('aberta');

    await act(async () => {
      vi.advanceTimersByTime(40_000);
    });
    fireEvent.keyDown(window);
    await act(async () => {
      vi.advanceTimersByTime(40_000);
    });
    expect(screen.getByTestId('state').textContent).toBe('aberta');

    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByTestId('state').textContent).toBe('fechada:inatividade');
    expect(services.auth.recordLock).toHaveBeenCalledWith(session, 'inatividade');
    vi.useRealTimers();
  });
});
