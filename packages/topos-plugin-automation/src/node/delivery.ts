import { createHash } from 'node:crypto';
import type { AutomationHost } from './host-context.js';

interface PendingResult {
  sessionId: string;
  workspaceId: string;
  bindingId: string;
  inputId: string;
  status?: 'unavailable';
  output?: string;
  reason?: string;
}
function prefix(host: AutomationHost): string {
  return `users/${host.userId}/connectors/results`;
}
export async function registerAutomationDelivery(
  host: AutomationHost,
  result: PendingResult,
): Promise<void> {
  const id = createHash('sha256').update(result.inputId).digest('hex');
  await host.process.docs.write(`${prefix(host)}/${id}.json`, JSON.stringify(result));
}
export async function cancelAutomationDelivery(
  host: AutomationHost,
  inputId: string,
): Promise<void> {
  const id = createHash('sha256').update(inputId).digest('hex');
  await host.process.docs.delete(`${prefix(host)}/${id}.json`);
}
export async function flushAutomationDeliveries(host: AutomationHost): Promise<void> {
  const manager = host.platform.notifications();
  for (const key of await host.process.docs.list(prefix(host))) {
    await deliverPending(host, manager, key).catch(() => undefined);
  }
  await manager.engine.flush();
}

async function deliverPending(
  host: AutomationHost,
  manager: ReturnType<AutomationHost['platform']['notifications']>,
  key: string,
): Promise<void> {
  const raw = await host.process.docs.read(key);
  if (raw === null) {
    return;
  }
  const result = JSON.parse(raw) as PendingResult;
  if (result.status === 'unavailable') {
    return;
  }
  const outcome = await host.platform.inputOutcome(
    result.workspaceId,
    result.sessionId,
    result.inputId,
  );
  if (!outcome.settled) {
    return;
  }
  const listing = await manager.list();
  const connection = listing.connections.find(
    (one) => one.id === listing.bindings.find((item) => item.id === result.bindingId)?.connectionId,
  );
  if (connection !== undefined && !listing.catalog.some((one) => one.id === connection.provider)) {
    return;
  }
  try {
    await manager.engine.queueDelivery(
      result.bindingId,
      outcome.text || '定时任务已结束，请在桌面端查看结果。',
      result.inputId,
    );
  } catch {
    await host.process.docs.write(
      key,
      JSON.stringify({
        ...result,
        status: 'unavailable',
        output: outcome.text,
        reason: '通知目标已删除或不可用；任务结果已保留，请重新选择连接器会话。',
      } satisfies PendingResult),
    );
    return;
  }
  await host.process.docs.delete(key);
}

export function startAutomationDeliveries(host: AutomationHost): () => Promise<void> {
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
