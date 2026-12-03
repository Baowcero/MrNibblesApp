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
