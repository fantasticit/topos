import type { MemoryReranker } from './rerank.js';
/**
 * 分级记忆的装配（P8 `topos-memory-plugins` §6.1）。
 *
 * 与工作项一样是**显式开关**：不给 `memory` 配置即整块不装。记忆会改变模型在
 * 一次全新会话里的开场判断（它会带着上次的结论进来），那是部署方要显式选择的
 * 东西，不是一个可以替它默认打开的开关——尤其因为写进去的东西跨会话长期有效。
 *
 * 落点由 P1 早就留好：用户级 `<home>/users/<uid>/memory`、工作区级 `<ws>/memory`。
 * 这里不接受调用方另给目录，理由与工具面的工作区根同：两份配置必然漂移。
 *
 * **本模块住在插件包里，但它拿到的一律是装配好的东西**（`RunContext`、进程级
 * `DocStore`、已有的事件总线），自己造不出任何接缝——与 core 里那两道闸的要求
 * 一字不差，只是位置换了。
 */
import {
  type AgentEventSink,
  AGENT_PRE_STEP,
  type Disposer,
  type ClaimedEvent,
  type ModelVisibleEvent,
  type RunContext,
  type SessionLog,
  type WorkspaceContext,
} from '@topos/core';
import { sourceHistoryOf, visibilityOf, isFullyVisible, sourceRefOf } from '@topos/core/extension';
import type { StoredRecord, SessionEvent } from '@topos/core';

import { userMemoryDirOf, workspaceMemoryDirOf } from './paths.js';
import { memoryContextDisplayEvent, memoryContextShouldDisplay } from './display.js';
import {
  MEMORY_CONTEXT_EVENT,
  memoryContextEvent,
  type MemoryContextEvent,
  type MemoryContextPayload,
} from './events.js';
import {
  createEmbeddingVectorCache,
  recallMemories,
  type EmbeddingProvider,
  type EmbeddingVectorCache,
} from './recall.js';
import { createMemoryRepository } from './repository.js';
import type { MemoryMutationCoordinator } from './repository.js';
import type { MemoryProposalScheduler } from './organizer.js';
import {
  MEMORY_NAMESPACE,
  type MemoryRecord,
  type MemoryRepository,
  type MemoryRevision,
} from './types.js';

/**
 * 记忆装配在 `AgentConfig.extensions` 里的键。
 *
 * **导出成常量**：组合根引它而不是抄 `'topos.memory'` 这个字面量——抄错的后果是
 * 整块记忆安静地不装，没有任何一处报错（那正是本能力块历史上真实发生过的事故形态）。
 *
 * 值取自 `MEMORY_NAMESPACE`：它与本包扩展事件的线上前缀是**同一个串**（理由写在那里）。
 */
export const MEMORY_CONFIG_KEY = MEMORY_NAMESPACE;

/**
 * `52-memory.md` 那一节的装配标志名。
 *
 * 提示词节写着 `when: memory`，而 `promptFlagsOf` 已经不认识这个标志了（能力块搬走时
 * 把自己那一行删掉，见 core 的 `prompt-flags.ts`）。组合根经 `promptContext.flags`
 * 把它递进去，值就是"这次装没装记忆"。
 */
export const MEMORY_PROMPT_FLAG = 'memory';

/** 记忆装配的开关。给一份即装上，仓储留空则按标准落点自建。 */
export interface MemoryConfig {
  /** 权威仓储。不给则由插件按四层作用域标准落点装配。 */
  readonly repository?: MemoryRepository | undefined;
  /** 长期写入协调器；Node owner 缺省建立文件协调器，显式覆盖保持原样。 */
  readonly coordinator?: MemoryMutationCoordinator | undefined;
  /** 显式预算覆盖；缺省按模型窗口的 5% 计算。 */
  readonly budgetTokens?: number | undefined;
  readonly contextWindowTokens?: number | undefined;
  readonly reranker?: MemoryReranker | undefined;
  readonly rerankTimeoutMs?: number | undefined;
  readonly embedding?: EmbeddingProvider | undefined;
  readonly embeddingCache?: EmbeddingVectorCache | undefined;
  readonly embeddingTimeoutMs?: number | undefined;
  /** 候选整理模型；由尚未迁出的平台模型 access 临时提供，运行时所有权仍归 Memory。 */
  readonly proposalOrganizer?: import('./organizer.js').MemoryOrganizer | undefined;
  /** 候选整理默认关闭；只有组合根提供持久调度器时才启用。 */
  readonly proposalScheduler?: MemoryProposalScheduler | undefined;
  /** 关闭自动召回，只留工具面。写得进读得出，但不主动形成上下文快照。 */
  readonly inject?: boolean | undefined;
}

/**
 * 一份会话共用的仓储状态。**会话桶按会话缓存，运行桶按运行独占。**
 *
 * 用户级与工作区级落文件，建几份都指向同一批字节；`session` / `run` 两级活在
 * 仓储状态中。工具面与召回器必须取得同一仓储，否则模型刚写下的会话级记忆无法在
 * 下一步召回。
 *
 * 缓存键是**会话**而不是运行：会话级记忆的生存期按定义就是那个会话，
 * 按运行缓存等于每次运行都把它清空一次，那一级就名存实亡。
 *
 * 运行级桶挂在 `RunContext` 的弱引用缓存上，不进入会话共享状态。
 *
 * `workspaceId` 取工作区标识而非路径：它是跨工作区读取判定的唯一依据，而路径
 * 会因为挂载点不同而变。
 *
 * **`docs` 必须取进程级那一份（根是 AGENT_HOME），不能另建一个以工作区为根的。**
 * `DocKey` 相对根解析，根外的绝对键会被相对化成 `../..` 开头的形式，随后被段校验
 * 拦下（`store/local/doc-store.ts` 的 `splitKey`）。而 `workspace.scope.root` 是
 * `<ws>/files` 那个沙箱根，`<ws>/memory` 与 `<home>/users/<uid>/memory` **都在它之外**——
 * 因此两级长期记忆必须使用进程级文档存储。
 */
function sessionKeyOf(workspace: WorkspaceContext, sessionId: string): string {
  return JSON.stringify([workspace.scope.userId, workspace.scope.workspaceId, sessionId]);
}

function sessionMap<T>(
  cache: WeakMap<object, Map<string, T>>,
  workspace: WorkspaceContext,
): Map<string, T> {
  const process = workspace.process;
  const existing = cache.get(process);
  if (existing !== undefined) {
    return existing;
  }
  const created = new Map<string, T>();
  cache.set(process, created);
  return created;
}

interface SessionMemoryState {
  readonly records: MemoryRecord[];
  readonly history: Map<string, MemoryRevision[]>;
}

const repositoryStateByProcess = new WeakMap<object, Map<string, SessionMemoryState>>();
export interface MemoryRepositoryPersistence {
  readonly coordinator?: MemoryMutationCoordinator | undefined;
  readonly repository: MemoryRepository;
}

const persistenceByRun = new WeakMap<object, MemoryRepositoryPersistence>();

/** 只读已绑定的运行持久化对；owner 重挂时必须先尊重既有原子绑定。 */
export function memoryRepositoryPersistenceOf(
  run: RunContext,
): MemoryRepositoryPersistence | undefined {
  return persistenceByRun.get(run);
}

/**
 * 标准落点的仓储：用户级与工作区级落文件，会话桶取这条会话共用的那一只，运行桶每次新建。
 * 不依赖 `RunContext`：主循环之外（例如执行方的一轮）也能按会话取到与主循环同一批记忆。
 */
export function sessionMemoryRepository(
  workspace: WorkspaceContext,
  sessionId: string,
  coordinator?: MemoryMutationCoordinator,
): MemoryRepository {
  const runtime = workspace.process;
  const sessions = sessionMap(repositoryStateByProcess, workspace);
  const sessionKey = sessionKeyOf(workspace, sessionId);
  const state = sessions.get(sessionKey) ?? {
    records: [],
    history: new Map<string, MemoryRevision[]>(),
  };
  sessions.set(sessionKey, state);
  return createMemoryRepository({
    docs: runtime.docs,
    workspaceId: workspace.scope.workspaceId,
    userMemoryDir: userMemoryDirOf(runtime.layout.user(workspace.scope.userId)),
    workspaceMemoryDir: workspaceMemoryDirOf(workspace.scope.paths),
    sessionRecords: state.records,
    sessionHistory: state.history,
    runRecords: [],
    runHistory: new Map(),
    ...(coordinator === undefined ? {} : { coordinator }),
  });
}

/** 持久化对按运行原子缓存；首次写协调器绑定不可替换。 */
export function createMemoryRepositoryPersistenceFor(
  run: RunContext,
  options: {
    readonly coordinator?: MemoryMutationCoordinator | undefined;
    readonly repository?: MemoryRepository | undefined;
  } = {},
): MemoryRepositoryPersistence {
  const cached = persistenceByRun.get(run);
  if (cached !== undefined) {
    if (options.repository !== undefined && cached.repository !== options.repository) {
      throw new Error('同一运行的记忆持久化对已经绑定另一份仓储。');
    }
    if (options.coordinator !== undefined && cached.coordinator !== options.coordinator) {
      throw new Error('同一运行的记忆仓储已经绑定另一份写协调器。');
    }
    return cached;
  }
  if (options.repository !== undefined) {
    const persistence = {
      repository: options.repository,
      ...(options.coordinator === undefined ? {} : { coordinator: options.coordinator }),
    };
    persistenceByRun.set(run, persistence);
    return persistence;
  }
  const repository = sessionMemoryRepository(
    run.session.workspace,
    run.session.log.sessionId,
    options.coordinator,
  );
  const persistence = {
    repository,
    ...(options.coordinator === undefined ? {} : { coordinator: options.coordinator }),
  };
  persistenceByRun.set(run, persistence);
  return persistence;
}

/** 仓储按运行缓存；会话桶向上复用，运行桶由运行独占。 */
export function createMemoryRepositoryFor(
  run: RunContext,
  options: { readonly coordinator?: MemoryMutationCoordinator | undefined } = {},
): MemoryRepository {
  return createMemoryRepositoryPersistenceFor(run, options).repository;
}

function contextEventOf(value: unknown): MemoryContextEvent | undefined {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('type' in value) ||
    value.type !== 'extension' ||
    !('extType' in value) ||
    value.extType !== MEMORY_CONTEXT_EVENT ||
    !('payload' in value) ||
    typeof value.payload !== 'object' ||
    value.payload === null
  ) {
    return undefined;
  }
  return value as MemoryContextEvent;
}

interface ContextCursor {
  observedSeq: number;
  readonly records: StoredRecord<SessionEvent>[];
  fullyVisible: boolean;
  latest?: { readonly seq: number; readonly payload: MemoryContextPayload } | undefined;
}

/**
 * 只读取上一步之后新增的日志记录。
 *
 * 记忆拦截器只需要两项状态：当前运行最近一次快照，以及它有没有被后来的替换投影遮蔽。
 * 原始日志增量读取；来源形态由同一工作集投影重建，不能再用单调前缀判断稀疏可见性。
 */
async function advanceContext(
  log: SessionLog,
  runId: string,
  cursor: ContextCursor,
): Promise<void> {
  let changed = false;
  for await (const record of log.read(cursor.observedSeq)) {
    cursor.observedSeq = record.seq;
    cursor.records.push(record);
    changed = true;
    const event = contextEventOf(record.value);
    if (event?.payload.runId === runId) {
      cursor.latest = { seq: record.seq, payload: event.payload };
    }
  }
  if (changed && cursor.latest !== undefined) {
    const source = cursor.records.find(({ seq }) => seq === cursor.latest?.seq);
    if (source !== undefined) {
      const history = sourceHistoryOf(cursor.records, {
        sessionId: log.sessionId,
        audience: { runId },
      });
      cursor.fullyVisible = isFullyVisible(visibilityOf(sourceRefOf(source), history));
    }
  }
}

export interface AttachMemoryContextOptions {
  readonly run: RunContext;
  readonly repository: MemoryRepository;
  readonly budgetTokens?: number | undefined;
  readonly contextWindowTokens?: number | undefined;
  readonly reranker?: MemoryReranker | undefined;
  readonly rerankTimeoutMs?: number | undefined;
  readonly embedding?: EmbeddingProvider | undefined;
  readonly embeddingCache?: EmbeddingVectorCache | undefined;
  readonly embeddingTimeoutMs?: number | undefined;
  readonly onNotice?: ((notice: { code: string; message: string }) => void) | undefined;
  readonly emit?: AgentEventSink | undefined;
}

/** 每轮首步检索一次；工具步骤复用，压缩遮蔽后只重落同一份已记录快照。 */
export function attachMemoryContext(options: AttachMemoryContextOptions): Disposer {
  const { run } = options;
  const log = run.session.log;
  const bus = run.session.workspace.process.registry.events;
  const cursor: ContextCursor = { observedSeq: 0, records: [], fullyVisible: true };
  // 组合根可递入按用户与工作区持有的长生命周期缓存；独立装配则退回本次运行私有缓存。
  const embeddingCache =
    options.embedding === undefined
      ? undefined
      : (options.embeddingCache ?? createEmbeddingVectorCache());
  return bus.use(AGENT_PRE_STEP, async (payload, next) => {
    if (payload.runId !== run.runId) {
      return next();
    }
    await advanceContext(log, run.runId, cursor);
    const turnId = `${run.runId}:${payload.turnIndex}`;
    const query = queryOf(payload.claim.inputs);
    if (cursor.latest?.payload.turnId !== turnId && query !== '') {
      const result = await recallMemories({
        repository: options.repository,
        signal: run.signal,
        reranker: options.reranker,
        rerankTimeoutMs: options.rerankTimeoutMs,
        query,
        runId: run.runId,
        turnId,
        ...(options.budgetTokens === undefined ? {} : { budgetTokens: options.budgetTokens }),
        ...(options.contextWindowTokens === undefined
          ? {}
          : { contextWindowTokens: options.contextWindowTokens }),
        ...(options.embedding === undefined ? {} : { embedding: options.embedding }),
        ...(embeddingCache === undefined ? {} : { embeddingCache }),
        ...(options.embeddingTimeoutMs === undefined
          ? {}
          : { embeddingTimeoutMs: options.embeddingTimeoutMs }),
      });
      const appended = await log.append([result.event]);
      cursor.latest = { seq: appended.to, payload: result.payload };
      cursor.fullyVisible = true;
      if (memoryContextShouldDisplay(result.payload)) {
        options.emit?.(memoryContextDisplayEvent(result.payload));
      }
      for (const fallback of result.payload.fallback) {
        options.onNotice?.({
          code: `${MEMORY_NAMESPACE}.${fallback}`,
          message: `记忆召回已降级：${fallback}。`,
        });
      }
    }
    const current = cursor.latest;
    // 空快照已经清除槽位，没有需要恢复的正文。
    if (current !== undefined && current.payload.text !== '' && !cursor.fullyVisible) {
      const appended = await log.append([memoryContextEvent(current.payload)]);
      cursor.latest = { seq: appended.to, payload: current.payload };
      cursor.fullyVisible = true;
      if (memoryContextShouldDisplay(current.payload)) {
        options.emit?.(memoryContextDisplayEvent(current.payload));
      }
    }
    return next();
  });
}

/**
 * 本步**认领**的那些用户消息拼成的查询。这是主路。
 *
 * `turn.ts` 的前半程顺序是「拦截 → 认领 → 落盘」：本拦截器跑的时候，用户这一轮
 * 说的话**还没进日志**。只读日志的后果有两个，且都没有任何现象——
 * 全新会话的第一步查询为空、一条记忆都注不进去；此后每一步都拿**上一轮**的
 * 问题去检索，命中默默变差。
 */
function queryOf(inputs: readonly ClaimedEvent[]): string {
  return inputs
    .filter(
      (one): one is Extract<ModelVisibleEvent, { type: 'user.message' }> =>
        one.type === 'user.message',
    )
    .map((one) => one.text)
    .join('\n');
}

/**
 * 从一次运行的配置里取出记忆那一份。**认不出就是没装**。
 *
 * `extensions` 是个 `Record<string, unknown>` 口袋，core 一个键都不解释——校验因此
 * 归这里。判据刻意宽松到只认"是个对象"：`MemoryConfig` 三个字段全可缺省，
 * 而 `{}`（"按标准落点装上"）是最常见的写法，两个宿主传的都是它。
 *
 * 传了个**不是对象**的东西回 `undefined` 而不是抛：整块不装是这块能力本来就有的合法
 * 状态（`preview.seam` 那条样板），而一次装配失误不该把整次运行打死在起跑线上。
 */
export function memoryConfigOf(config: {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}): MemoryConfig | undefined {
  const raw = config.extensions?.[MEMORY_CONFIG_KEY];
  return typeof raw === 'object' && raw !== null ? (raw as MemoryConfig) : undefined;
}
