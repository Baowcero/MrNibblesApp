import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { api } from '@/lib/api';
import { emitLive, setUnread } from '@/lib/live';
import { useSession } from '@/lib/session';

const EVERY_MS = 15_000;
interface N { id: string; type: string }

/**
 * Keeps the signed-in screens fresh without pulling down to refresh: every 15 s (and when the app comes back to the front)
 * it looks for new notifications. A new one reloads the account (so an approval shows at once) and tells the live screens to reload.
 */
export function LiveSync() {
  const { reload } = useSession();
  const last = useRef<string | null | undefined>(undefined);

  const check = useCallback(async () => {
    try {
      const r = await api<{ data: N[]; unread: number }>('notifications');
      setUnread(r.unread);
      const top = r.data[0]?.id ?? null;
      if (last.current === undefined) { last.current = top; return; }
      if (top === last.current) return;
      const at = last.current ? r.data.findIndex((n) => n.id === last.current) : -1;
      const fresh = at === -1 ? r.data : r.data.slice(0, at);
      last.current = top;
      if (fresh.some((n) => n.type === 'account_update')) await reload();
      emitLive();
    } catch { /* offline: try again on the next tick */ }
  }, [reload]);

  useEffect(() => {
    void check();
    const t = setInterval(() => { if (AppState.currentState === 'active') void check(); }, EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void check(); });
    return () => { clearInterval(t); sub.remove(); };
  }, [check]);

  return null;
}
