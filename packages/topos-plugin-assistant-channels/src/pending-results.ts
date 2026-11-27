import type { PluginAgentAccess } from '@topos/plugin-node-api';
import type { ConnectorManager } from './manager.js';
import { pendingDeliveryPrefix } from './delivery-control.js';
interface PendingRuntime {
  context: {
    userId: string;
    agent: PluginAgentAccess;
    runtime: {
      docs: {
        read(key: string): Promise<string | null>;
        write(key: string, text: string): Promise<void>;
        delete(key: string): Promise<unknown>;
        list(prefix: string): Promise<readonly string[]>;
      };
    };
  };
  manager: ConnectorManager;
}
interface PendingDelivery {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly bindingId: string;
  readonly inputId: string;
  readonly status?: 'unavailable' | undefined;
  readonly output?: string | undefined;
  readonly reason?: string | undefined;
}

export async function flushPendingResults(runtime: PendingRuntime): Promise<void> {
  const { docs } = runtime.context.runtime;
  for (const key of await docs.list(pendingDeliveryPrefix(runtime.context.userId))) {
    await deliverPending(runtime, key).catch(() => undefined);
  }
}
async function deliverPending(runtime: PendingRuntime, key: string): Promise<void> {
  const { docs } = runtime.context.runtime;
  const raw = await docs.read(key);
  if (raw === null) {
    return;
  }
  const result = JSON.parse(raw) as PendingDelivery;
  if (result.status === 'unavailable') {
    return;
  }
  const outcome = await runtime.context.agent.readInputOutcome(
    result.workspaceId,
    result.sessionId,
    result.inputId,
  );
  if (!outcome.settled) {
    return;
  }
  const listing = await runtime.manager.list();
  const binding = listing.bindings.find((item) => item.id === result.bindingId);
  const connection = listing.connections.find((item) => item.id === binding?.connectionId);
  if (connection !== undefined && !listing.catalog.some((one) => one.id === connection.provider)) {
    return;
  }
  try {
    await runtime.manager.engine.queueDelivery(
      result.bindingId,
      outcome.text || '定时任务已结束，请在应用中查看结果。',
      result.inputId,
    );
  } catch {
    await docs.write(
      key,
      JSON.stringify({
        ...result,
        status: 'unavailable',
        output: outcome.text,
        reason: '通知目标已删除或不可用；任务结果已保留，请重新选择消息通道会话。',
      } satisfies PendingDelivery),
    );
    return;
  }
  await docs.delete(key);
}
