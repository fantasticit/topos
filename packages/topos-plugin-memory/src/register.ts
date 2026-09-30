/**
 * 记忆插件**往运行时里挂东西的那一处**：快照投影规则 + 每轮召回拦截器。
 *
 * ## 为什么是 import 副作用，而不是一个 `install()`
 *
 * 与 core 的 `session/model-visible.ts` / `composition/interceptors.ts` 同一条理由：
 * 注册表与它的内容分家，就会出现"谁先 import 决定表里有没有东西"的加载顺序地雷，
 * 而地雷不会有任何东西报错。这里反过来把它焊死：**引了这个包，规则就已经在表里**。
 * 组合根要做的只剩两件事——把配置放进 `extensions`、把工具与提示词目录递进去。
 *
 * ## 装不装由配置说了算，注册本身无条件
 *
 * 拦截器**总是注册**，而它的 `attach` 在这次运行没配记忆时返回 `undefined`
 * ——那是 `RunInterceptor` 约定的"这次不装"。反过来做（按配置决定注册不注册）
 * 会让同一个进程里的两次运行共用一张全局表却要不同的答案。
 *
 * ## 摘得掉
 *
 * 两个撤销句柄合成一个 `uninstallMemory()` 转出去，用例靠它把进程级的表恢复原样；
 * 产线不该调它——摘掉之后历史日志里的记忆注入会当场从模型历史里消失。
 */
import {
  RUN_INTERCEPTOR_ORDERS,
  registerExtensionReplayPayload,
  registerModelVisibleEvent,
  registerRunInterceptor,
  type RunInterceptorContext,
} from '@topos/core/extension';
import type { Disposer, Tool, ToolExtension } from '@topos/core';

import { memoryContextReplayPayload } from './display.js';
import { MEMORY_CONTEXT_EVENT, projectMemoryContext, type MemoryContextEvent } from './events.js';
import {
  attachMemoryContext,
  createMemoryRepositoryFor,
  MEMORY_CONFIG_KEY,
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

export const MEMORY_RUN_INTERCEPTORS = Object.freeze([
  Object.freeze({
    id: 'memory-injection',
    order: RUN_INTERCEPTOR_ORDERS['memory-injection'],
    attach: attachMemoryInject,
  }),
  Object.freeze({
    id: 'memory-organizer',
    order: RUN_INTERCEPTOR_ORDERS['memory-organizer'],
    attach: attachOrganizer,
  }),
]);

const disposers: Disposer[] = [
  registerModelVisibleEvent<MemoryContextEvent>(MEMORY_CONTEXT_EVENT, projectMemoryContext),
  registerExtensionReplayPayload(MEMORY_CONTEXT_EVENT, (event) =>
    memoryContextReplayPayload((event as MemoryContextEvent).payload),
  ),
  ...MEMORY_RUN_INTERCEPTORS.map((interceptor) => registerRunInterceptor(interceptor)),
];

/** 把本包注册进运行时的东西全部摘掉。**幂等**，给用例用。 */
export function uninstallMemory(): void {
  for (const off of disposers.splice(0)) {
    off();
  }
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
export function memoryToolExtension(memory?: MemoryConfig): ToolExtension {
  return ({ run, config }): readonly Tool[] => {
    const own = memory ?? (config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig | undefined);
    if (own === undefined) {
      return [];
    }
    const repository = repositoryFor(run, own);
    const proposals = createMemoryProposalRepository({
      docs: run.session.workspace.process.docs,
      repository,
      dir: `${run.session.workspace.scope.paths.memory}/proposals`,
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
