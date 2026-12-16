import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Session } from '../infra/auth/authService';
import { useServices } from './ServicesContext';

export type LockReason = 'manual' | 'inatividade' | 'restauracao';

interface SessionContextValue {
  session: Session | null;
  lastLockReason: LockReason | null;
  inactivityMinutes: number;
  start(session: Session): void;
  lock(reason: LockReason): void;
  setInactivityMinutes(minutes: number): void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
const CHECK_INTERVAL_MS = 5_000;

/**
 * Sessão em memória: as chaves de dados existem apenas enquanto a sessão está
 * aberta. Bloqueio manual, por inatividade ou após restauração descarta as chaves
 * e exige nova autenticação.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const services = useServices();
  const [session, setSession] = useState<Session | null>(null);
  const [lastLockReason, setLastLockReason] = useState<LockReason | null>(null);
  const [inactivityMinutes, setInactivityMinutes] = useState(10);
  const lastActivity = useRef(0);
  const sessionRef = useRef<Session | null>(null);

  const start = useCallback(
    (next: Session) => {
      sessionRef.current = next;
      lastActivity.current = Date.now();
      setSession(next);
      setLastLockReason(null);
      services.settings
        .get()
        .then((s) => setInactivityMinutes(s.inactivityLockMinutes))
        .catch(() => undefined);
    },
    [services],
  );

  const lock = useCallback(
    (reason: LockReason) => {
      const current = sessionRef.current;
      sessionRef.current = null;
      setSession(null);
      setLastLockReason(reason);
      if (current && reason !== 'restauracao') {
        services.auth.recordLock(current, reason).catch(() => undefined);
      }
    },
    [services],
  );

  useEffect(() => {
    if (!session) return;
    const touch = () => {
      lastActivity.current = Date.now();
    };
    for (const event of ACTIVITY_EVENTS) window.addEventListener(event, touch, { passive: true });
    const timer = window.setInterval(() => {
      if (Date.now() - lastActivity.current >= inactivityMinutes * 60_000) lock('inatividade');
    }, CHECK_INTERVAL_MS);
    return () => {
      for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, touch);
      window.clearInterval(timer);
    };
  }, [session, inactivityMinutes, lock]);

  const value = useMemo(
    () => ({ session, lastLockReason, inactivityMinutes, start, lock, setInactivityMinutes }),
    [session, lastLockReason, inactivityMinutes, start, lock],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('SessionContext ausente.');
  return ctx;
}

export function useRequiredSession(): Session {
  const { session } = useSession();
  if (!session) throw new Error('Sessão não iniciada.');
  return session;
}
