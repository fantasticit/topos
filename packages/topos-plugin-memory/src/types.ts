/**
 * 记忆：**日志的投影**，不是日志之外的旁路（design §7 / §12）。
 *
 * 四级作用域，两种寿命：
 *
 *  - **用户级 / 工作区级**由权威仓储落为单记录 JSON 文档与不可变修订，长期存活，
 *    **只由显式写入或用户批准的候选产生**。旧的 JSONL 不再读取，也不会参与检索。
 *  - **会话级 / 运行级**只活在对应作用域的生命周期里，不落长期存储。它们的生存期就是
 *    那个作用域本身；落盘只会制造一批没人会去清理的垃圾。
 *
 * **零外部服务是硬要求**：本地 JSON + BM25 是完整基线；embedding 只是一项可选增强。
 * 本地记录始终是唯一真相，词法索引、向量和融合排序都是可删除、可重建的派生结果。
 */

/**
 * 记忆的作用域。**四级**：运行 / 会话 / 工作区 / 用户。
 *
 * 寿命分两档：`user` / `workspace` 落盘长期存活且**只由显式写入产生**；
 * `session` / `run` 只活在对应作用域的生命周期里——它们的生存期就是那个作用域本身。
 *
 * **这张表的主人是本包**：core 不认识记忆，会话协议里也没有任何一处约束它
 * （design §23，C2-1）。消费者一律从这里取，不另抄一份。
 */
export const MEMORY_SCOPES = ['run', 'session', 'workspace', 'user'] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];

/**
 * **本包在两个命名空间里共用的那一个标识。**
 *
 * 它同时是：装配配置口袋里的键（`MEMORY_CONFIG_KEY`），以及扩展事件线上类型的前缀
 * （例如 `topos.memory.context`）。**必须是同一个字符串**——那本来就是「这一块能力」的
 * 名字，两个名字会让「这条事件是谁发的」与「这份配置是谁的」在两张表里各答一次，
 * 而两次迟早不一样，且不一样的那天没有任何一处会红。
 *
 * 住在 `types.ts` 是因为它必须是**叶子**：`display.ts` 在模块求值期就要用它算线上
 * 类型，而 `runtime.ts → display.ts` 已经是一条边——把它放在 `runtime.ts` 里再由
 * `display.ts` 引回去就成了环，那条环的失败形态是模块初始化期的 TDZ 报错。
 *
 * **与包名 `@topos/plugin-memory` 刻意不是同一个串**：那个是 npm 上的名字，用在提示词
 * 来源标识上（`MEMORY_PLUGIN_ID`）；这个是运行时命名空间。
 */
export const MEMORY_NAMESPACE = 'topos.memory';

/** 长期落盘的两级。其余两级随作用域消亡。 */
export const PERSISTENT_MEMORY_SCOPES = [
  'user',
  'workspace',
] as const satisfies readonly MemoryScope[];
export type PersistentMemoryScope = (typeof PERSISTENT_MEMORY_SCOPES)[number];

/** 生命周期与召回策略正交：同一作用域内既可常驻，也可按相关性召回。 */
export const MEMORY_RECALL_POLICIES = ['always', 'relevant'] as const;
export type MemoryRecallPolicy = (typeof MEMORY_RECALL_POLICIES)[number];

export const MEMORY_SOURCES = ['model', 'user', 'organizer'] as const;
export type MemorySource = (typeof MEMORY_SOURCES)[number];

export interface MemoryProvenance {
  readonly sessionId?: string | undefined;
  readonly runId?: string | undefined;
  readonly approvedAt?: number | undefined;
}

/** 新能力只能在自己的命名键下扩展记录；核心字段演进必须提升磁盘 schema。 */
export type MemoryExtensions = Readonly<Record<string, unknown>>;

/** 唯一的活动记录模型。持久层中的每份活动文档只保存这一条记录。 */
export interface MemoryRecord {
  readonly id: string;
  readonly revision: number;
  readonly scope: MemoryScope;
  readonly recall: MemoryRecallPolicy;
  readonly text: string;
  readonly tags: readonly string[];
  readonly source: MemorySource;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly provenance?: MemoryProvenance | undefined;
  readonly extensions?: MemoryExtensions | undefined;
}

export const MEMORY_REVISION_OPERATIONS = ['add', 'update', 'remove'] as const;
export type MemoryRevisionOperation = (typeof MEMORY_REVISION_OPERATIONS)[number];

/** 不可变修订；删除也留一份带操作类型的审计事实。 */
export interface MemoryRevision {
  readonly operation: MemoryRevisionOperation;
  readonly record: MemoryRecord;
  readonly at: number;
}

export interface MemoryCreateInput {
  readonly id?: string | undefined;
  readonly scope: MemoryScope;
  readonly recall?: MemoryRecallPolicy | undefined;
  readonly text: string;
  readonly tags?: readonly string[] | undefined;
  readonly source?: MemorySource | undefined;
  readonly provenance?: MemoryProvenance | undefined;
  readonly extensions?: MemoryExtensions | undefined;
}

export interface MemoryUpdateInput {
  readonly expectedRevision: number;
  readonly recall?: MemoryRecallPolicy | undefined;
  readonly text?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly source?: MemorySource | undefined;
  readonly provenance?: MemoryProvenance | undefined;
  readonly extensions?: MemoryExtensions | undefined;
}

/** 删除修订的审计元数据；普通工具无需提供，候选审核用它实现崩溃后幂等恢复。 */
export interface MemoryRemoveMetadata {
  readonly provenance?: MemoryProvenance | undefined;
  readonly extensions?: MemoryExtensions | undefined;
}

export interface MemoryRecordProblem {
  readonly scope: MemoryScope;
  readonly key: string;
  readonly code: 'corrupt-record' | 'unsupported-version';
  readonly message: string;
}

export interface MemoryRepositoryScan {
  readonly records: readonly MemoryRecord[];
  readonly problems: readonly MemoryRecordProblem[];
}

export interface MemoryHistoryScan {
  readonly revisions: readonly MemoryRevision[];
  readonly problems: readonly MemoryRecordProblem[];
}

export interface MemoryRepository {
  create(input: MemoryCreateInput): Promise<MemoryRecord>;
  /** 按稳定标识读取活动头；更新、删除与候选审核不得退化成全表扫描。 */
  readonly get?:
    | ((scope: MemoryScope, id: string, workspaceId?: string) => Promise<MemoryRecord | null>)
    | undefined;
  list(scope: MemoryScope, workspaceId?: string): Promise<readonly MemoryRecord[]>;
  update(scope: MemoryScope, id: string, input: MemoryUpdateInput): Promise<MemoryRecord | null>;
  remove(
    scope: MemoryScope,
    id: string,
    expectedRevision: number,
    workspaceId?: string,
    metadata?: MemoryRemoveMetadata,
  ): Promise<boolean>;
  history(scope: MemoryScope, id: string): Promise<readonly MemoryRevision[]>;
  /** 修订历史逐项隔离坏文档；控制面应优先使用它呈现健康修订与问题。 */
  readonly historyScan?:
    ((scope: MemoryScope, id: string) => Promise<MemoryHistoryScan>) | undefined;
  /** 支持隔离坏记录的实现应提供；`list` 只返回健康记录，控制面应优先用本接口呈现问题。 */
  readonly scan?:
    ((scope: MemoryScope, workspaceId?: string) => Promise<MemoryRepositoryScan>) | undefined;
}

/** 检索命中。**带解释**：不可解释的检索没法排障，也没法让用户知道该改哪一条。 */
export interface MemoryHit {
  readonly record: MemoryRecord;
  readonly score: number;
  /** 命中的词。让"为什么是它"这个问题有答案。 */
  readonly matched: readonly string[];
}

export interface MemoryQuery {
  readonly text: string;
  readonly scopes?: readonly MemoryScope[] | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly limit?: number | undefined;
}

/**
 * 检索结果。
 *
 * `truncated` 不是装饰：静默截断会让"没检索到"与"被截掉了"无法区分，
 * 而这两件事的处置完全相反（前者该换个词，后者该缩小范围）。
 */
export interface MemorySearchResult {
  readonly hits: readonly MemoryHit[];
  readonly truncated: boolean;
}

export const MEMORY_ERROR_CODES = [
  /** 跨工作区读取，或读一个当前上下文不可见的作用域。 */
  'scope-forbidden',
  /** 落盘的记录坏了（非法 JSON、缺必填字段）。 */
  'corrupt-record',
  'invalid-input',
  /** 更新或删除基于过期修订，调用方必须重新读取后再决定。 */
  'revision-conflict',
  /** 另一个进程持续持有同一长期作用域的写事务。 */
  'write-conflict',
  /** 数据由更高版本写入；旧端必须只读失败，不能把未来字段覆盖掉。 */
  'unsupported-version',
] as const;
export type MemoryErrorCode = (typeof MEMORY_ERROR_CODES)[number];

export class MemoryError extends Error {
  readonly code: MemoryErrorCode;

  constructor(code: MemoryErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MemoryError';
    this.code = code;
  }
}
