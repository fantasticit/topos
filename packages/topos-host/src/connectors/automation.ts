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
    /*
     * **逐条隔离**。
     *
     * 这一轮里任何一条出问题都不许把其余的一起拖下水：`queueDelivery` 在收件目标
     * 不再获准时会抛，而外层的定时器用 `.catch(() => undefined)` 把异常吞掉——
     * 不隔离的话，排在它后面的结果一条都不会处理，每两秒重来一次、永远卡在同一条上，
     * 且屏幕上没有任何现象。
     *
     * 这里只吞"读不出来"那一类（文件损坏、会话日志暂时读不到）：它们下一轮还会再试。
     * "投不出去"那一类由 {@link deliverPending} 自己落成可解释的状态。
     */
    await deliverPending(host, manager, key).catch(() => undefined);
  }
  await manager.engine.flush();
}

async function deliverPending(
  host: ToposHost,
  manager: ReturnType<typeof connectorManagerFor>,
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
  const records = await readSessionLog(host, result.workspaceId, result.sessionId);
  const outcome = inputResult(
    records.map((one) => one.value),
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
    /*
     * **提供方暂时不在不是终态**：插件被停用或正在重载时就是这个形态，下一轮再试。
     * 落成 `unavailable` 的话，一次插件重载会把在途的结果全变成要用户手工重选的一档。
     */
    return;
  }
  try {
    /*
     * 收件目标是否还在、是否仍获准，判定只有 `queueDelivery` 里那一处——这里再抄一份
     * 弱一点的（只看绑定与连接在不在）只会让两处不一致，而不一致的那半正是会抛的那半。
     */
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
