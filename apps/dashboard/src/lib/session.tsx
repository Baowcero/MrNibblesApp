'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { IDLE_SECONDS, IDLE_WARN_SECONDS } from '@/lib/idle';

export interface Profile { id: string; full_name: string; phone: string; roles: string[]; must_change_password: boolean }
interface Ctx { user: Profile | null; reload: () => Promise<void>; logout: () => Promise<void> }

const SessionCtx = createContext<Ctx>({ user: null, reload: async () => undefined, logout: async () => undefined });
export const useSession = () => useContext(SessionCtx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Profile | null>(null);
  const router = useRouter();

  const reload = useCallback(async () => {
    try {
      const res = await fetch('/api/session', { cache: 'no-store' });
      if (!res.ok) { router.replace('/login'); return; }
      const d = await res.json();
      setUser((d.user ?? d) as Profile);
    } catch {
      /* offline: keep what we have */
    }
  }, [router]);

  const logout = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace('/login');
  }, [router]);

  useEffect(() => { void reload(); }, [reload]);
  return (
    <SessionCtx.Provider value={{ user, reload, logout }}>
      {children}
      <IdleGuard />
    </SessionCtx.Provider>
  );
}

const LAST = 'mn_last_activity';
const EVENTS = ['mousemove', 'mousedown', 'keydown', 'scroll', 'wheel', 'touchstart', 'click'] as const;

/** Signs the person out after IDLE_SECONDS of no mouse, keyboard or touch use. Activity in any open tab counts. */
async function signOutIdle() {
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  window.location.replace('/login?idle=1');
}

function IdleGuard() {
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => {
    let last = Date.now();
    let lastWrite = 0;
    let lastPing = 0;
    let done = false;

    const end = () => { if (!done) { done = true; void signOutIdle(); } };
    const ping = () => {
      lastPing = Date.now();
      fetch('/api/auth/activity', { method: 'POST' }).then((r) => { if (r.status === 401) end(); }).catch(() => undefined);
    };
    const seen = () => {
      const now = Date.now();
      last = now;
      if (now - lastWrite > 1000) { lastWrite = now; try { localStorage.setItem(LAST, String(now)); } catch { /* private mode */ } }
      if (now - lastPing > 15_000) ping();
    };
    const tick = () => {
      let newest = last;
      try { newest = Math.max(last, Number(localStorage.getItem(LAST)) || 0); } catch { /* ignore */ }
      const idle = (Date.now() - newest) / 1000;
      if (idle >= IDLE_SECONDS) return end();
      setLeft(idle >= IDLE_SECONDS - IDLE_WARN_SECONDS ? Math.ceil(IDLE_SECONDS - idle) : null);
    };

    seen();
    for (const e of EVENTS) window.addEventListener(e, seen, { passive: true });
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    const timer = window.setInterval(tick, 1000);
    return () => {
      for (const e of EVENTS) window.removeEventListener(e, seen);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('focus', tick);
      window.clearInterval(timer);
    };
  }, []);

  if (left === null) return null;
  return (
    <div role="alert" style={{ position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', zIndex: 100, background: '#101a33', color: '#fff', padding: '12px 18px', borderRadius: 14, boxShadow: '0 8px 30px rgba(0,0,0,.25)', fontSize: 14, fontWeight: 600 }}>
      Signing you out in {left}s because you have been inactive. Move the mouse to stay signed in.
    </div>
  );
}
