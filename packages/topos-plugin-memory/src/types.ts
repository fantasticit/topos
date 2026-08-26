/**
 * 记忆：**日志的投影**，不是日志之外的旁路（design §7 / §12）。
 *
 * 四级作用域，两种寿命：
 *
 *  - **用户级 / 工作区级**落 jsonl，长期存活，**只由显式写入产生**（模型调工具，或用户
 *    直接改文件）。**不做「每轮自动提取事实」**——那是成本黑洞：写进去的内容不可预测、
 *    不可审计，错了会污染此后所有会话，而且没有任何人会去核对它。
 *  - **会话级 / 运行级**只活在对应作用域的生命周期里，不落长期存储。它们的生存期就是
 *    那个作用域本身；落盘只会制造一批没人会去清理的垃圾。
 *
 * **零依赖是硬要求**：jsonl + 关键词/BM25。几百条规模下它打得过语义检索，且可解释、
 * 可用文本工具查看、可手工修改。外部记忆服务作为可选提供方接在同一接缝之后——
 * 不做默认依赖（其 TS 客户端默认导出是托管云版本，且需要嵌入模型，而当前端点不提供）。
 */
import { MEMORY_SCOPES, type MemoryScope } from '@topos/core';

/*
 * **作用域表留在 core**：它是 `MemoryInjectedEvent.scope` 的取值表，而那条事件已经
 * 冻进 v1、已经写进历史会话日志。搬走词汇表等于改一次线上契约（协调裁决二）。
 * 本包转出它，是为了让消费者只引一个包就够——引的仍是同一份常量，不是副本。
 */
export { MEMORY_SCOPES };
export type { MemoryScope };

/**
 * **本包在两个命名空间里共用的那一个标识。**
 *
 * 它同时是：装配配置口袋里的键（`MEMORY_CONFIG_KEY`），以及扩展事件线上类型的前缀
 * （`topos.memory.injected`）。**必须是同一个字符串**——那本来就是「这一块能力」的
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
export const PERSISTENT_MEMORY_SCOPES: readonly MemoryScope[] = ['user', 'workspace'];

/**
 * 一条记忆。
 *
 * **形状刻意扁平**：它要能被用户用文本编辑器直接看懂、直接改（spec 的验收点）。
 * 嵌套结构一旦进来，"可手工修改"就退化成"可手工修改但很容易改坏"。
 */
export interface MemoryRecord {
  readonly id: string;
  readonly scope: MemoryScope;
  /** 正文。人写给自己看的那种一句话。 */
  readonly text: string;
  readonly tags?: readonly string[] | undefined;
  /** 谁写的：模型显式写入，还是用户手工编辑。 */
  readonly source?: 'model' | 'user' | undefined;
  readonly at?: number | undefined;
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

/**
 * 记忆接缝。
 *
 * **跨工作区读取必须被拒绝**（spec）：工作区是记忆的命名空间边界，
 * 而"读到别人工作区的记忆"在配置枚举上等同于越权读。
 */
export interface MemoryStore {
  write(record: Omit<MemoryRecord, 'id'> & { readonly id?: string }): Promise<MemoryRecord>;
  /** 读某个作用域的全部记录。检索是纯函数，吃的就是它的产物。 */
  list(scope: MemoryScope): Promise<readonly MemoryRecord[]>;
  /**
   * 原位更新一条。标识与作用域不由编辑者改动，避免一次修订变成“删旧建新”。
   * 返回 `null` 表示目标已经不存在；调用方据此向用户说明冲突，而不是冒充保存成功。
   */
  update(
    scope: MemoryScope,
    id: string,
    record: Omit<MemoryRecord, 'id' | 'scope'>,
  ): Promise<MemoryRecord | null>;
  /** 删一条。用户手工编辑文件是另一条等价路径——两者不该有一条是特权的。 */
  remove(scope: MemoryScope, id: string): Promise<boolean>;
}

export const MEMORY_ERROR_CODES = [
  /** 跨工作区读取，或读一个当前上下文不可见的作用域。 */
  'scope-forbidden',
  /** 落盘的记录坏了（非法 JSON、缺必填字段）。 */
  'corrupt-record',
  'invalid-input',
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
