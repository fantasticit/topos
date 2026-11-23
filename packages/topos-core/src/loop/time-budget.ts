import type { RunState } from './state.js';

function toolTimeLeft(state: RunState): number | undefined {
  const budget = state.options.budgetMs;
  if (budget === undefined) {
    return undefined;
  }
  const reserve = Math.min(15_000, Math.ceil(budget / 5));
  const elapsed = (state.options.now ?? Date.now)() - state.startedAt;
  return budget - reserve - elapsed;
}

export function shouldFinalize(state: RunState): boolean {
  return (toolTimeLeft(state) ?? Infinity) <= 0;
}

export function toolSignal(state: RunState): AbortSignal | undefined {
  const left = toolTimeLeft(state);
  const signal = state.options.signal;
  if (left === undefined) {
    return signal;
  }
  const cutoff =
    left <= 0 ? AbortSignal.abort('已进入收尾时间') : AbortSignal.timeout(Math.ceil(left));
  return signal === undefined ? cutoff : AbortSignal.any([signal, cutoff]);
}
