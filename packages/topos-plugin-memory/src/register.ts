/** 记忆投影、最小化重放与拦截器由显式owner注册。 */
import { type ExtensionEvent, type RunInterceptorContext } from '@topos/core/extension';
import type { Disposer, KernelPluginRegistry, Tool, ToolExtension } from '@topos/core';

import { memoryContextReplayPayload } from './display.js';
import { MEMORY_CONTEXT_EVENT, projectMemoryContext, type MemoryContextEvent } from './events.js';
import {
  attachMemoryContext,
  createMemoryRepositoryFor,
  memoryConfigOf,
  type MemoryConfig,
} from './runtime.js';
import { MEMORY_TOOL_PROPOSAL_VERSION, createMemoryRepositoryTools } from './repository-tools.js';
import { createMemoryProposalRepository, type MemoryProposalSource } from './proposals.js';
import { attachMemoryOrganizer } from './organizer.js';

/** 本包的 id。提示词目录的来源标识与它一致，`order` 越界时错误信息里印的就是它。 */
export const MEMORY_PLUGIN_ID = '@topos/plugin-memory';

function repositoryFor(run: RunInterceptorContext['run'], memory: MemoryConfig) {
  return (
    memory.repository ??
    createMemoryRepositoryFor(run, {
      ...(memory.coordinator === undefined ? {} : { coordinator: memory.coordinator }),
    })
  );
}

/**
 * 记忆的每轮召回。挂在**请求前**拦截点上，与工作项视图同一处，主循环一行不改。
 *
 * **`inject: false` 只关注入、不关工具面**：那时模型仍写得进查得到，只是不会有
 * 东西被主动塞进上下文。两件事分开，是因为"别自动往上下文里塞"与"别用记忆"
 * 是两个不同的部署决定。
 */
function attachMemoryInject({ run, config }: RunInterceptorContext): Disposer | undefined {
  const memory = memoryConfigOf(config);
  if (memory === undefined || memory.inject === false) {
    return undefined;
  }
  return attachMemoryContext({
    run,
    repository: repositoryFor(run, memory),
    ...(memory.budgetTokens === undefined ? {} : { budgetTokens: memory.budgetTokens }),
    ...(memory.contextWindowTokens === undefined
      ? {}
      : { contextWindowTokens: memory.contextWindowTokens }),
    ...(memory.embedding === undefined ? {} : { embedding: memory.embedding }),
    ...(memory.embeddingCache === undefined ? {} : { embeddingCache: memory.embeddingCache }),
    ...(memory.embeddingTimeoutMs === undefined
      ? {}
      : { embeddingTimeoutMs: memory.embeddingTimeoutMs }),
    onNotice: (notice) => config.events?.({ type: 'notice', level: 'warn', ...notice }),
    ...(config.events === undefined ? {} : { emit: config.events }),
  });
}

function attachOrganizer({ run, config }: RunInterceptorContext): Disposer | undefined {
  const memory = memoryConfigOf(config);
  if (memory?.proposalScheduler === undefined) {
    return undefined;
  }
  return attachMemoryOrganizer({
    run,
    repository: repositoryFor(run, memory),
    scheduler: memory.proposalScheduler,
    onNotice: (notice) => config.events?.({ type: 'notice', level: 'warn', ...notice }),
  });
}

const replayPayload = (event: ExtensionEvent) =>
  memoryContextReplayPayload((event as MemoryContextEvent).payload);

export function registerMemory(registry: KernelPluginRegistry): void {
  registry.addModelVisibleEvent<MemoryContextEvent>(MEMORY_CONTEXT_EVENT, projectMemoryContext);
  registry.addExtensionReplayPayload(MEMORY_CONTEXT_EVENT, replayPayload);
  registry.addRunInterceptor({
    id: 'memory-injection',
    phase: 'preparation',
    order: 140,
    attach: attachMemoryInject,
  });
  registry.addRunInterceptor({
    id: 'memory-organizer',
    phase: 'preparation',
    order: 170,
    attach: attachOrganizer,
  });
}

/**
 * 记忆工具（写 / 查 / 更新 / 删）的贡献。
 *
 * **走 `toolExtensions` 而不是 `extraTools`**：它要与自动召回**共用同一份仓储**
 * （`createMemoryRepositoryFor` 按会话与运行分桶），而那份仓储只有拿到 `RunContext`
 * 才建得出来。
 * 入参给一份配置而不是去读 `extensions`：工具贡献是组合根**当场造的闭包**，
 * 配置直接闭进去比绕一圈口袋更直接（拦截器没有这条路，见 `ToolSuiteConfig.extensions`）。
 *
 * 只装工具面不开注入是合法配置（`inject: false`）：那时模型写得进、查得到，
 * 但不会有东西被主动塞进上下文——适合"记忆由用户维护、模型按需查"的部署。
 */
export function memoryToolExtension(memory: MemoryConfig = {}): ToolExtension {
  return ({ run }): readonly Tool[] => {
    const repository = repositoryFor(run, memory);
    const proposals = createMemoryProposalRepository({
      docs: run.session.workspace.process.docs,
      repository,
      dir: `${run.session.workspace.scope.paths.memory}/proposals`,
      ...(memory.coordinator === undefined ? {} : { coordinator: memory.coordinator }),
    });
    return createMemoryRepositoryTools({
      repository,
      proposals,
      proposalSource: () => proposalSourceOf(run),
    });
  };
}

async function proposalSourceOf(run: RunInterceptorContext['run']): Promise<MemoryProposalSource> {
  const records = await run.session.log.records();
  let fromSeq: number | undefined;
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index];
    if (record?.value.type === 'user.message') {
      fromSeq = record.seq;
      break;
    }
  }
  const toSeq = records.at(-1)?.seq;
  if (fromSeq === undefined || toSeq === undefined || toSeq < fromSeq) {
    throw new Error('当前轮次缺少可审计的用户消息区间，不能创建记忆候选。');
  }
  return {
    sessionId: run.session.log.sessionId,
    runId: run.runId,
    fromSeq,
    toSeq,
    promptVersion: MEMORY_TOOL_PROPOSAL_VERSION,
  };
}
