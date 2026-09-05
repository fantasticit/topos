import { createHash } from 'node:crypto';
import type { ToposHost } from '../host.js';
import { readSessionLog } from '../session-logs.js';
import { inputResult } from './dispatch.js';
import { connectorManagerFor } from './wiring.js';

interface PendingResult {
  sessionId: string;
  workspaceId: string;
  bindingId: string;
  inputId: string;
  status?: 'unavailable';
  output?: string;
  reason?: string;
}
function prefix(host: ToposHost): string {
  return `users/${host.userId}/connectors/results`;
}
export async function registerAutomationDelivery(
  host: ToposHost,
  result: PendingResult,
): Promise<void> {
  const id = createHash('sha256').update(result.inputId).digest('hex');
  await host.process.docs.write(`${prefix(host)}/${id}.json`, JSON.stringify(result));
}
export async function cancelAutomationDelivery(host: ToposHost, inputId: string): Promise<void> {
  const id = createHash('sha256').update(inputId).digest('hex');
  await host.process.docs.delete(`${prefix(host)}/${id}.json`);
}
export async function flushAutomationDeliveries(host: ToposHost): Promise<void> {
  const manager = connectorManagerFor(host);
  for (const key of await host.process.docs.list(prefix(host))) {
    const raw = await host.process.docs.read(key);
    if (raw === null) {
      continue;
    }
    const result = JSON.parse(raw) as PendingResult;
    if (result.status === 'unavailable') {
      continue;
    }
    const records = await readSessionLog(host, result.workspaceId, result.sessionId);
    const outcome = inputResult(
      records.map((one) => one.value),
      result.inputId,
    );
    if (!outcome.settled) {
      continue;
    }
    const listing = await manager.list();
    const binding = listing.bindings.find((one) => one.id === result.bindingId);
    if (
      binding !== undefined &&
      listing.connections.some((one) => one.id === binding.connectionId)
    ) {
      await manager.engine.queueDelivery(
        result.bindingId,
        outcome.text || '定时任务已结束，请在桌面端查看结果。',
        result.inputId,
      );
      await host.process.docs.delete(key);
      continue;
    }
    await host.process.docs.write(
      key,
      JSON.stringify({
        ...result,
        status: 'unavailable',
        output: outcome.text,
        reason: '通知目标已删除或不可用；任务结果已保留，请重新选择连接器会话。',
      } satisfies PendingResult),
    );
  }
  await manager.engine.flush();
}
export function startAutomationDeliveries(host: ToposHost): () => Promise<void> {
  let running: Promise<void> = Promise.resolve();
  let busy = false;
  const tick = (): void => {
    if (busy) {
      return;
    }
    busy = true;
    running = flushAutomationDeliveries(host)
      .catch(() => undefined)
      .finally(() => {
        busy = false;
      });
  };
  const timer = setInterval(tick, 2000);
  tick();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
