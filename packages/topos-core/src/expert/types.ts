/**
 * 专家：**一组能力的命名组合**（工具面 / 提示词分节 / 模型档位 / 文件效果模式）。
 *
 * 子代理与团队成员都是某个专家配置的一次实例化——不是两套配置机制。这条把
 * 「起一个只读的调研子代理」这件事从"每个调用点各写一串参数"变成"引用一个名字"，
 * 而名字背后那份配置是可审计、可版本化、可由用户改的数据。
 *
 * **配置是数据，不是代码。** 专家文件里只声明"要哪些工具、哪些提示词分节、什么模式"，
 * 不声明"怎么做"——后者是提示词正文的事。这条界线让专家可以来自插件而不必信任它。
 */
import type { ConfinedSandboxMode, SandboxMode } from '../exec/index.js';

/** 专家名。文件名即名字（`<ws>/experts/<name>.json`）。 */
export type ExpertName = string;

/**
 * 模型档位。**不是模型名**：档位是"要多强的脑子"，具体映射到哪个模型由部署方定。
 *
 * 写死模型名会让每个专家配置都绑死一家端点，换端点时要改一遍所有专家文件；
 * 而档位只有三档，映射表只有一份。
 */
export const MODEL_TIERS = ['fast', 'balanced', 'deep'] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

export interface ExpertConfig {
  readonly name: ExpertName;
  /** 一句话说清这个专家干什么。进模型的专家清单，模型据此选人。 */
  readonly description: string;
  /**
   * 允许的工具名单。**白名单而不是黑名单**：新增一个工具时，黑名单制的专家会
   * 悄悄获得它，而没有任何地方会报错——那正是"不含写入类工具的专家"这条要防的事。
   */
  readonly tools: readonly string[];
  /** 追加的提示词分节 id（在核心节之后、插件节之前）。 */
  readonly promptSections?: readonly string[] | undefined;
  readonly tier?: ModelTier | undefined;
  /**
   * 文件效果模式。**缺省 `read-only`**——子代理默认更严的边界（spec）。
   * 要写入必须在配置里显式声明，且实例化时仍要走审批。
   *
   * **类型是 `ConfinedSandboxMode` 而不是 `SandboxMode`：配置文件里声明不出
   * `danger-full-access`。** 专家配置是数据，可以来自插件、来自用户目录、来自将来的
   * 专家市场；能在数据里声明"我完全不受限"，等于把沙箱的开关交给了任何能往
   * `<ws>/experts/` 放一个 json 的人，而本文件开头那句"可以来自插件而不必信任它"
   * 当场作废。不受限执行是**部署级**决定，只能由宿主在装配处显式给出。
   */
  readonly mode?: ConfinedSandboxMode | undefined;
}

/**
 * 一次实例化的结果：**已经解析好的**能力集合，不再有"待解释"的字段。
 *
 * 与 `ExpertConfig` 分成两个类型是刻意的：配置是**声明**（可能引用不存在的工具、
 * 未知的模式），实例是**事实**。把两者合成一个，"这个专家到底能不能写文件"
 * 就永远要在使用点重新解释一遍，而解释两遍必然漂移。
 */
export interface ResolvedExpert {
  readonly name: ExpertName;
  readonly description: string;
  /** 已按白名单筛过的工具名。 */
  readonly toolNames: readonly string[];
  readonly promptSections: readonly string[];
  readonly tier: ModelTier;
  readonly mode: SandboxMode;
}

export const EXPERT_ERROR_CODES = [
  /** 没有这个名字的专家。 */
  'expert-not-found',
  /** 配置文件不是合法 JSON，或缺必填字段，或字段类型不对。 */
  'expert-invalid',
  /** 声明了未知的工具名 / 模式 / 档位。 */
  'expert-unknown-capability',
] as const;
export type ExpertErrorCode = (typeof EXPERT_ERROR_CODES)[number];

export class ExpertError extends Error {
  readonly code: ExpertErrorCode;
  /** 可选项清单。模型拼错名字时，这是它唯一能自救的信息。 */
  readonly available: readonly ExpertName[];

  constructor(
    code: ExpertErrorCode,
    message: string,
    options?: { available?: readonly ExpertName[]; cause?: unknown },
  ) {
    super(message, options === undefined ? undefined : { cause: options.cause });
    this.name = 'ExpertError';
    this.code = code;
    this.available = options?.available ?? [];
  }
}

/**
 * 专家配置的来源。**只读**：专家由用户与插件提供，运行时不写它。
 *
 * 做成端口而不是直接读盘：`src/` 下除 `store/local/` 与 `node/` 外禁 `node:fs`，
 * 而这条规矩的回报正是——换成从数据库、从插件清单里取专家，这一层一行都不用改。
 */
export interface ExpertSource {
  /** 取一份配置的原始文本；没有这个名字时返回 `null`（"没有"是正常状态，不是异常）。 */
  load(name: ExpertName): Promise<string | null>;
  /** 已登记的专家名，用于未知名时给出可选项。 */
  list(): Promise<readonly ExpertName[]>;
}
