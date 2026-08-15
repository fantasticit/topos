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
import type { MemoryScope } from '../session/types.js';

export type { MemoryScope };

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
