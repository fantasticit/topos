import {
  backgroundServiceContribution,
  type PluginBackgroundServiceContext,
} from '@topos/plugin-node-api';

import { createAutomationDispatch } from './dispatch.js';
import {
  automationStoreFor,
  provideAutomationDispatch,
  provideAutomationManualRun,
} from './host-state.js';
import { createManualRun } from './manual-run.js';
import { startRunOutcomeWatcher } from './outcome.js';

function requiredContext(context: PluginBackgroundServiceContext) {
  if (
    context.runtime === undefined ||
    context.userId === undefined ||
    context.agent === undefined
  ) {
    throw new Error(
      '定时任务后台服务缺少运行能力、用户身份或 Agent 端口，因此不会启动。' +
        '请检查当前宿主是否提供完整的插件后台服务上下文。',
    );
  }
  return {
    runtime: context.runtime,
    userId: context.userId,
    agent: context.agent,
  };
}

/**
 * Automation 的进程级运行时。
 *
 * 派发、结局订阅与手动运行都由同一份后台贡献拥有；Host 只负责按插件启用状态启停句柄。
 * 调度循环仍在迁移途中，下一步会并入同一个句柄。
 */
export const automationBackgroundService = backgroundServiceContribution(async (context) => {
  const runtime = requiredContext(context);
  const owner = { process: runtime.runtime, userId: runtime.userId };
  const store = automationStoreFor(owner);
  const outcomes = startRunOutcomeWatcher({
    subscribe: runtime.agent.subscribe,
    store,
    onError: (error: unknown) => {
      process.stderr.write(`[topos-plugin-automation] 定时任务结局落盘失败：${String(error)}\n`);
    },
  });
  const dispatch = createAutomationDispatch(runtime, outcomes);
  const revokeDispatch = provideAutomationDispatch(owner, dispatch);
  const revokeManualRun = provideAutomationManualRun(
    owner,
    createManualRun({ store, dispatch, now: Date.now }),
  );
  let closed = false;
  return {
    close() {
      if (closed) {
        return;
      }
      closed = true;
      revokeManualRun();
      revokeDispatch();
      outcomes.stop();
    },
  };
});
