/**
 * 组合根 · 模型客户端的装配。
 *
 * **单独一个文件，是因为它有两个调用方**：`agent.ts`（主对话）与 `interceptors.ts`
 * （自动压缩要一个不带提示词缓存的客户端）。留在 `agent.ts` 里的话，拦截器那一侧
 * 就得反向 import 它，而 `agent.ts` 又要 import 拦截器注册表——运行时成环。
 */
import { createCacheAssembler, createModelClient } from '../model/index.js';
import type { ModelClient, ModelTransport } from '../model/index.js';

import type { AgentConfig } from './agent.js';
import { CompositionError } from './errors.js';
import type { RunContext } from './run.js';

/**
 * 端点：本次装配给的优先，其次是进程层那份。
 *
 * **没有端点就在装配处拒绝**。让运行跑到第一次模型调用才发现没有传输层，
 * 会把一次装配失误伪装成端点故障。
 */
function transportOf(run: RunContext, config: AgentConfig): ModelTransport {
  const transport = config.transport ?? run.session.workspace.process.transport;
  if (transport === undefined) {
    throw new CompositionError(
      'MODEL_TRANSPORT_MISSING',
      `装配运行 ${run.runId} 的 agent 需要一个模型端点：请把实现了 ModelTransport 的对象` +
        '传给 createProcessContext({ transport }) 或 createAgent(run, { transport })。' +
        '本包不认识任何端点，也不会替部署方猜一个。',
    );
  }
  return transport;
}

export function modelClientOf(run: RunContext, config: AgentConfig): ModelClient {
  return createModelClient({
    transport: transportOf(run, config),
    ...(config.events === undefined ? {} : { events: config.events }),
    ...(config.telemetry === undefined ? {} : { telemetry: config.telemetry }),
    ...(config.retry === undefined ? {} : { retry: config.retry }),
    // 闸原样传下去，**不在这里造**：在这里造就是每次装配各一份，而额度是共享的。
    ...(config.rateLimiter === undefined ? {} : { rateLimiter: config.rateLimiter }),
    ...(config.cache === false ? {} : { cache: createCacheAssembler(config.cache ?? {}) }),
  });
}
