/**
 * **执行方的一轮也带上记忆**：平台的会话上下文贡献。主循环每轮的召回挂在 `AGENT_PRE_STEP` 上，
 * 依赖主循环装配出的 `RunContext`；执行方的一轮没有主循环，这里另走一条只按会话取仓储与配置的路，
 * 检索本身与主循环同一个 `recallMemories`。
 *
 * - 仓储：这条会话绑定了实例记忆（由本插件自己保存的绑定判定）就用实例仓储，否则用标准落点的
 *   仓储（会话桶与主循环共用）。
 * - 语义检索：本插件的嵌入模型槽配置了就用，没配置或调用失败按词法召回（`recallMemories` 自带降级）。
 * - 正文与主循环注入的快照同一份渲染结果；没有召回到任何条目即不带。
 */
import {
  sessionContextContribution,
  type PluginSessionContextRequest,
} from '@topos/plugin-node-api';

import { memoryEmbeddingConfigFor } from './embedding-cache-pool.js';
import { instanceMemoryForSession } from './instance-memory.js';
import { MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_RERANK_MODEL_SLOT } from './model-slots.js';
import { recallMemories } from './recall.js';
import { requestMemoryRerank } from './rerank-model.js';
import { sessionMemoryRepository } from './runtime.js';

/** 交给执行方时的来源标签。 */
export const MEMORY_SESSION_CONTEXT_LABEL = '记忆';

async function contribute({
  workspace,
  sessionId,
  text,
  signal,
  auxiliaryModels,
}: PluginSessionContextRequest) {
  if (text.trim() === '') {
    return undefined;
  }
  const instance = await instanceMemoryForSession(workspace, sessionId);
  const repository = instance?.repository ?? sessionMemoryRepository(workspace, sessionId);
  const embedding = auxiliaryModels?.embedding(MEMORY_EMBEDDING_MODEL_SLOT.key);
  const rerank = auxiliaryModels?.bind(MEMORY_RERANK_MODEL_SLOT.key, requestMemoryRerank);
  const result = await recallMemories({
    repository,
    query: text,
    runId: sessionId,
    turnId: `${sessionId}:session-context`,
    signal,
    ...memoryEmbeddingConfigFor(workspace, embedding),
    ...(rerank === undefined
      ? {}
      : {
          reranker: {
            rerank: (query: string, documents: readonly string[], abort?: AbortSignal) =>
              rerank({ query, documents }, abort),
          },
        }),
  });
  return result.payload.text === ''
    ? undefined
    : { label: MEMORY_SESSION_CONTEXT_LABEL, text: result.payload.text };
}

export const memorySessionContext = sessionContextContribution({
  auxiliaryModelSlots: [MEMORY_EMBEDDING_MODEL_SLOT.key, MEMORY_RERANK_MODEL_SLOT.key],
  contribute,
});
