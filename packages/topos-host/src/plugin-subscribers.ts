import type { ToposHost } from './host.js';

interface SubscriberState {
  count: number;
  readonly listeners: Set<(count: number) => void>;
}
const states = new WeakMap<ToposHost, SubscriberState>();
function stateOf(host: ToposHost): SubscriberState {
  let state = states.get(host);
  if (!state) {
    state = { count: 0, listeners: new Set() };
    states.set(host, state);
  }
  return state;
}
function deliver(host: ToposHost, listener: (count: number) => void, count: number): void {
  try {
    listener(count);
  } catch (error) {
    host.onPluginNotice?.(`PLUGIN_SUBSCRIBER_FAILED: ${String(error)}`);
  }
}
export function observeHostSubscribers(
  host: ToposHost,
  listener: (count: number) => void,
): () => void {
  const state = stateOf(host);
  state.listeners.add(listener);
  deliver(host, listener, state.count);
  return () => {
    state.listeners.delete(listener);
  };
}
export function setHostSubscriberCount(host: ToposHost, count: number): void {
  const state = stateOf(host);
  state.count = count;
  for (const listener of state.listeners) {
    deliver(host, listener, count);
  }
}
