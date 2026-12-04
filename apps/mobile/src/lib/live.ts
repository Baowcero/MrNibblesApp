/** A tiny "something changed on the server" signal. LiveSync fires it when a new notification arrives; live screens reload when it fires. */
type Fn = () => void;
const listeners = new Set<Fn>();
export const emitLive = () => listeners.forEach((f) => f());
export function subscribeLive(f: Fn) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

// ---- unread notification count (shown as a badge on the bell)
import { useSyncExternalStore } from 'react';
let unread = 0;
const unreadListeners = new Set<Fn>();
export function setUnread(n: number) {
  const next = Math.max(0, n);
  if (next === unread) return;
  unread = next;
  unreadListeners.forEach((f) => f());
}
export const bumpUnread = (by: number) => setUnread(unread + by);
export const useUnread = () =>
  useSyncExternalStore(
    (f) => {
      unreadListeners.add(f);
      return () => {
        unreadListeners.delete(f);
      };
    },
    () => unread,
    () => 0,
  );
