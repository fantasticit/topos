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
  type ModelVisibleEvent,
  type RunContext,
  type SessionLog,
} from '@topos/core';
import { maskBoundaryOf } from '@topos/core/extension';

import { memoryContextDisplayEvent, memoryContextShouldDisplay } from './display.js';
import {
  MEMORY_CONTEXT_EVENT,
  memoryContextEvent,
  type MemoryContextEvent,
  type MemoryContextPayload,
} from './events.js';
import {
  recallMemories,
  type EmbeddingProvider,
  type EmbeddingVectorCache,
  type MemoryCandidateIndex,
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
  /** 长期写入的宿主协调器；Node 组合根应提供跨进程实现。 */
  readonly coordinator?: MemoryMutationCoordinator | undefined;
  /** 显式预算覆盖；缺省按模型窗口的 5% 计算。 */
  readonly budgetTokens?: number | undefined;
  readonly contextWindowTokens?: number | undefined;
  readonly embedding?: EmbeddingProvider | undefined;
  readonly embeddingCache?: EmbeddingVectorCache | undefined;
  readonly embeddingTimeoutMs?: number | undefined;
  /** 可选派生索引；权威内容仍由 repository 水合并核验修订。 */
  readonly candidateIndex?: MemoryCandidateIndex | undefined;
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
function sessionKeyOf(run: RunContext): string {
  const { workspace, log } = run.session;
  return JSON.stringify([workspace.scope.userId, workspace.scope.workspaceId, log.sessionId]);
}

function sessionMap<T>(cache: WeakMap<object, Map<string, T>>, run: RunContext): Map<string, T> {
  const process = run.session.workspace.process;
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
const repositoriesByRun = new WeakMap<object, MemoryRepository>();

/** 仓储按运行缓存；会话桶向上复用，运行桶由每个 `RunContext` 独占。 */
export function createMemoryRepositoryFor(
  run: RunContext,
  options: { readonly coordinator?: MemoryMutationCoordinator | undefined } = {},
): MemoryRepository {
  const cached = repositoriesByRun.get(run);
  if (cached !== undefined) {
    return cached;
  }
  const session = run.session;
  const workspace = session.workspace;
  const runtime = workspace.process;
  const sessions = sessionMap(repositoryStateByProcess, run);
  const sessionKey = sessionKeyOf(run);
  const state = sessions.get(sessionKey) ?? {
    records: [],
    history: new Map<string, MemoryRevision[]>(),
  };
  sessions.set(sessionKey, state);
  const repository = createMemoryRepository({
    docs: runtime.docs,
    workspaceId: workspace.scope.workspaceId,
    userMemoryDir: runtime.layout.user(workspace.scope.userId).memoryDir,
    workspaceMemoryDir: workspace.scope.paths.memory,
    sessionRecords: state.records,
    sessionHistory: state.history,
    runRecords: [],
    runHistory: new Map(),
    ...(options.coordinator === undefined ? {} : { coordinator: options.coordinator }),
  });
  repositoriesByRun.set(run, repository);
  return repository;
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

async function latestContextPayload(
  log: SessionLog,
  runId: string,
  turnId?: string,
): Promise<MemoryContextPayload | undefined> {
  const records = await log.records();
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const event = contextEventOf(records[index]?.value);
    if (
      event !== undefined &&
      event.payload.runId === runId &&
      (turnId === undefined || event.payload.turnId === turnId)
    ) {
      return event.payload;
    }
  }
  return undefined;
}

async function contextIsVisible(log: SessionLog, payload: MemoryContextPayload): Promise<boolean> {
  const records = await log.records();
  const boundary = maskBoundaryOf(records, { runId: payload.runId });
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index];
    if (record === undefined || record.seq <= boundary) {
      break;
    }
    const event = contextEventOf(record.value);
    if (event !== undefined) {
      if (event.payload.runId !== payload.runId) {
        continue;
      }
      return event.payload.turnId === payload.turnId && event.payload.text === payload.text;
    }
  }
  return false;
}

export interface AttachMemoryContextOptions {
  readonly run: RunContext;
  readonly repository: MemoryRepository;
  readonly budgetTokens?: number | undefined;
  readonly contextWindowTokens?: number | undefined;
  readonly embedding?: EmbeddingProvider | undefined;
  readonly embeddingCache?: EmbeddingVectorCache | undefined;
  readonly embeddingTimeoutMs?: number | undefined;
  readonly candidateIndex?: MemoryCandidateIndex | undefined;
  readonly onNotice?: ((notice: { code: string; message: string }) => void) | undefined;
  readonly emit?: AgentEventSink | undefined;
}

/** 每轮首步检索一次；工具步骤复用，压缩遮蔽后只重落同一份已记录快照。 */
export function attachMemoryContext(options: AttachMemoryContextOptions): Disposer {
  const { run } = options;
  const log = run.session.log;
  const bus = run.session.workspace.process.registry.events;
  let current: MemoryContextPayload | undefined;
  return bus.use(AGENT_PRE_STEP, async (payload, next) => {
    if (payload.runId !== run.runId) {
      return next();
    }
    const turnId = `${run.runId}:${payload.turnIndex}`;
    const query = queryOf(payload.claim.inputs);
    if (current?.turnId !== turnId) {
      current = await latestContextPayload(log, run.runId, turnId);
      if (current === undefined && query !== '') {
        const result = await recallMemories({
          repository: options.repository,
          query,
          runId: run.runId,
          turnId,
          ...(options.budgetTokens === undefined ? {} : { budgetTokens: options.budgetTokens }),
          ...(options.contextWindowTokens === undefined
            ? {}
            : { contextWindowTokens: options.contextWindowTokens }),
          ...(options.embedding === undefined ? {} : { embedding: options.embedding }),
          ...(options.embeddingCache === undefined
            ? {}
            : { embeddingCache: options.embeddingCache }),
          ...(options.embeddingTimeoutMs === undefined
            ? {}
            : { embeddingTimeoutMs: options.embeddingTimeoutMs }),
          ...(options.candidateIndex === undefined
            ? {}
            : { candidateIndex: options.candidateIndex }),
        });
        current = result.payload;
        await log.append([result.event]);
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
    }
    if (current === undefined) {
      current = await latestContextPayload(log, run.runId);
    }
    if (current !== undefined && !(await contextIsVisible(log, current))) {
      await log.append([memoryContextEvent(current)]);
      if (memoryContextShouldDisplay(current)) {
        options.emit?.(memoryContextDisplayEvent(current));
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
function queryOf(inputs: readonly ModelVisibleEvent[]): string {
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
