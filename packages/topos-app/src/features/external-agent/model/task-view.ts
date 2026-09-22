import type { ExternalAgentPort, ExternalTaskView } from './types.js';

export function currentTurn(task: ExternalTaskView, instructionId?: string) {
  const id = instructionId ?? task.lastInstruction?.id;
  return id === undefined ? task.turns?.at(-1) : task.turns?.find((turn) => turn.id === id);
}
export function retryTextOf(task: ExternalTaskView) {
  return task.lastInstruction?.text ?? currentTurn(task)?.text ?? task.task;
}
export function retryDisabled(retry: unknown, task: ExternalTaskView, port: ExternalAgentPort) {
  return retry === undefined || task.deliveryBlocked === true || port.connected?.() === false;
}
