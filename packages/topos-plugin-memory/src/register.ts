import {
  instanceMemoryDirOf,
  MEMORY_INSTANCE_CONFIG_KEY,
  type MemoryInstanceScope,
} from './instance-memory.js';
/**
 * 记忆插件**往运行时里挂东西的那一处**：快照投影规则 + 每轮召回拦截器。
 *
 * ## 谁负责登记
 *
 * 本文件只导出按运行求值的工具与拦截器。标准插件入口 `plugin.ts` 经 registrar 登记，
 * 激活事务负责统一撤销；公共入口本身没有全局副作用。
 * 组合根要做的只剩两件事——把配置放进 `extensions`、把工具与提示词目录递进去。
 *
 * ## 装不装由配置说了算，注册本身无条件
 *
 * 拦截器**总是注册**，而它的 `attach` 在这次运行没配记忆时返回 `undefined`
 * ——那是 `RunInterceptor` 约定的"这次不装"。反过来做（按配置决定注册不注册）
 * 会让同一个进程里的两次运行共用一张全局表却要不同的答案。
 *
 * 行为由标准插件激活事务登记并回收。
 */
import { RUN_INTERCEPTOR_ORDERS, type RunInterceptorContext } from '@topos/core/extension';
import type { Disposer, Tool, ToolExtension } from '@topos/core';

import {
  attachMemoryContext,
  createMemoryRepositoryFor,
  MEMORY_CONFIG_KEY,
  memoryConfigOf,
  type MemoryConfig,
} from './runtime.js';
import { MEMORY_TOOL_PROPOSAL_VERSION, createMemoryRepositoryTools } from './repository-tools.js';
import { memoryProposalsDirOf } from './paths.js';
import { createMemoryProposalRepository, type MemoryProposalSource } from './proposals.js';
import { attachMemoryOrganizer } from './organizer.js';
import { MEMORY_MODEL_CONTEXT_KEY, type MemoryModelContext } from './run-contribution.js';

/** 本包的 id。提示词目录的来源标识与它一致，`order` 越界时错误信息里印的就是它。 */
export { MEMORY_PLUGIN_ID } from './types.js';

/** 兼容显式嵌入配置优先；否则消费 Memory owner 从通用运行事实投影的真实窗口。 */
export function memoryContextWindowTokensOf(
  config: RunInterceptorContext['config'],
  memory: MemoryConfig,
): number | undefined {
  const runModel = config.extensions?.[MEMORY_MODEL_CONTEXT_KEY] as MemoryModelContext | undefined;
  return memory.contextWindowTokens ?? runModel?.contextWindowTokens;
}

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
  const contextWindowTokens = memoryContextWindowTokensOf(config, memory);
  return attachMemoryContext({
    run,
    repository: repositoryFor(run, memory),
    reranker: memory.reranker,
    rerankTimeoutMs: memory.rerankTimeoutMs,
    ...(memory.budgetTokens === undefined ? {} : { budgetTokens: memory.budgetTokens }),
    ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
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

export const MEMORY_RUN_INTERCEPTORS = Object.freeze([
  Object.freeze({
    id: 'memory-injection',
    order: RUN_INTERCEPTOR_ORDERS.inject,
    attach: attachMemoryInject,
  }),
  Object.freeze({
    id: 'memory-organizer',
    order: RUN_INTERCEPTOR_ORDERS['post-step'],
    attach: attachOrganizer,
  }),
]);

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
export function memoryToolExtension(memory?: MemoryConfig): ToolExtension {
  return ({ run, config }): readonly Tool[] => {
    const own = memory ?? (config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig | undefined);
    if (own === undefined) {
      return [];
    }
    const repository = repositoryFor(run, own);
    const scope = config.extensions?.[MEMORY_INSTANCE_CONFIG_KEY] as
      MemoryInstanceScope | undefined;
    const proposals = createMemoryProposalRepository({
      docs: run.session.workspace.process.docs,
      repository,
      dir:
        scope === undefined
          ? memoryProposalsDirOf(run.session.workspace.scope.paths)
          : `${instanceMemoryDirOf(run.session.workspace, scope)}/proposals`,
      ...(own.coordinator === undefined ? {} : { coordinator: own.coordinator }),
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
