/**
 * 知识库的词汇表与布局。**本文件是本包的契约**，实现分散在旁边几个模块里。
 *
 * ## 它与 `@topos/plugin-memory` 的边界只有一条硬理由：落点
 *
 * memory 落沙箱**外**（`<ws>/memory`），理由白纸黑字写在 core 的
 * `composition/workspace.ts`：「日志、清单、技能必须在 agent 可写范围之外，否则
 * "会话日志是唯一真相来源"这句话可以被 agent 自己改掉」。
 *
 * **这条理由对 wiki 整个不适用**——wiki 恰恰**必须**由 agent 大量改写。放沙箱外的
 * 代价是现成的文件工具与搜索全部够不着，要重造一套；而"编辑器开在另一半屏幕上
 * 实时看模型改了什么、git 白拿版本历史"当场全废。
 *
 * 记录形状、谁写、删除语义这三条差别**是当前实现差异，不是裁决**（论证见
 * `openspec/changes/topos-plugin-wiki/design.md` §1）。三个月后若有人来提合并，
 * 去看的是落点那一条。
 *
 * ## 三层，以及一条兑现不了的约束
 *
 * `raw/` 是源、只增不改；`gen/` 是模型独占；`SCHEMA.md` 是用户可随便改的约定。
 *
 * **「只增不改」由 `wiki_ingest` 兑现，而它只保证"经它写入时"。** 绕过它有两条路，
 * 且第二条比第一条宽：通用的 `fs-write` / `fs-edit`（`wiki/` 在沙箱根之内），
 * 以及 `Bash`——core 的 `tools/types.ts` 明写文件工具与 `Bash` 用**同一个**
 * `writableRootsFor` 算可写根。所以这条约束属于提示词节的纪律，
 * **不是立这个包的论据**（design §2 已把它从立包理由上撤下）。
 */

/**
 * 本包在两个命名空间里共用的那一个标识：装配配置口袋的键，以及将来若有扩展事件时
 * 的线上类型前缀。**必须是同一个字符串**——两个名字会让「这份配置是谁的」在两张表里
 * 各答一次，而两次迟早不一样，且不一样的那天没有任何一处会红。
 *
 * 与包名 `@topos/plugin-wiki` 刻意不是同一个串：那个是 npm 上的名字（用在提示词
 * 目录的来源标识上），这个是运行时命名空间。
 */
export const WIKI_NAMESPACE = 'topos.wiki';

/** 本包的 id。提示词目录的来源标识与它一致。 */
export const WIKI_PLUGIN_ID = '@topos/plugin-wiki';

/**
 * 三层的目录名与两份账本的文件名。**写成常量而不是散在各处的字面量**：
 * 布局是提示词节要教给模型的东西，两处各写一遍必然分叉，而分叉的现象是
 * 模型按提示词去找一个工具从来没建过的目录。
 */
export const WIKI_DIR = 'wiki';
export const WIKI_RAW_DIR = 'raw';
export const WIKI_GEN_DIR = 'gen';
export const WIKI_SCHEMA_FILE = 'SCHEMA.md';
export const WIKI_INDEX_FILE = 'index.md';
export const WIKI_LOG_FILE = 'log.md';

/**
 * `log.md` 每条的前缀形态：`## [YYYY-MM-DD] <操作> | <标题>`。
 *
 * 固定前缀不是排版洁癖——它让 `grep "^## \[" log.md | tail -5` 取得出最近几条，
 * 也就是用**最土的工具**就能回答"这几周模型往里塞了什么"。在 design §4 承认
 * 整理没有机器保证之后，它是唯一的人工复核入口。
 */
export const WIKI_LOG_ENTRY_PREFIX = '## [';

/** `log.md` 认识的操作。闭集——认不出的词会让上面那条 grep 取回一堆解释不了的行。 */
export const WIKI_LOG_ACTIONS = ['ingest', 'organize'] as const;
export type WikiLogAction = (typeof WIKI_LOG_ACTIONS)[number];

/**
 * 装配配置。放进 `extensions[WIKI_NAMESPACE]`，**不给即整块不装**。
 */
export interface WikiConfig {
  /**
   * 图像理解那一块开着没有。
   *
   * **必须由组合根告知**：`CAPABILITY_BLOCKS` 是宿主侧的表，本包读不到它。
   * 不告知的后果不是崩溃，是 `wiki_ingest` 收到一张图时**说不出实话**——
   * 它只能沉默地把文件存下来，而用户以为内容已经被读过了。
   */
  readonly imageUnderstanding?: boolean | undefined;
}

/**
 * 本包认得的失败档位。**闭集即"唯一真相"**：留一个不会发生的档位，下一个人会以为
 * 那件事的保护走的是它。
 *
 * `types.test.ts` 有一条对着 `src/` 数构造点的用例——**加一档而没有任何一处构造它，
 * 当场红**。这条纪律是一笔真账逼出来的：`raw-exists`（"往 `raw/` 写一个已经存在的
 * 名字就拒绝"）在这里挂了很久，而那条裁决**早就换了做法**——`landSource` 改成落在
 * 带序号的新名字上，不再拒绝。于是这一档在说一件不再发生的事，而"覆盖保护"看上去
 * 像是由它兑现的。它已被撤下。
 */
export const WIKI_ERROR_CODES = [
  /** `wiki/` 还没建（没跑过 `wiki_init`）。 */
  'not-initialized',
  'invalid-input',
] as const;
export type WikiErrorCode = (typeof WIKI_ERROR_CODES)[number];

export class WikiError extends Error {
  readonly code: WikiErrorCode;

  constructor(code: WikiErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'WikiError';
    this.code = code;
  }
}

/** 一份还没被整理进 `gen/` 的源。 */
export interface WikiPendingSource {
  /** 相对 `wiki/` 的路径，例如 `raw/2026-08-23-某份源.md`。 */
  readonly path: string;
  /** 落进 `raw/` 的时刻，取自 `log.md` 里那一条。取不到即 `undefined`。 */
  readonly ingestedAt?: string | undefined;
}

/** `wiki_status` / `wiki_organize` 都吃这一份事实。 */
export interface WikiSurvey {
  /** `wiki/` 建了没有。没建时其余字段一律是零值，不是"没有源"。 */
  readonly initialized: boolean;
  readonly rawCount: number;
  readonly genCount: number;
  /** 有 `index.md` 且非空。 */
  readonly hasIndex: boolean;
  /** 有 `log.md` 且非空。 */
  readonly hasLog: boolean;
  /** 还没有对应 `gen/` 页面的那些源。 */
  readonly pending: readonly WikiPendingSource[];
}
