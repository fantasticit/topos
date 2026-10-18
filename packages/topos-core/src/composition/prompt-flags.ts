import type { SandboxMode } from '../exec/sandbox.js';
import { allowsWrite } from '../tools/guard.js';

/**
 * 能力 → 提示词装配标志的**唯一**翻译处。
 *
 * `when` 只认单个标志名、未声明即抛 `UNKNOWN_FLAG`。因此组合根必须产出一份
 * **覆盖全集**的对象：装了的为真，没装的显式为假。漏一个，对应那一节整节装配失败。
 *
 * 标志之间的蕴含关系也只在这里保证——提示词文件是数据，不该写 `a && b`。
 *
 * ## 外置的能力块**不在这张表里**
 *
 * 它们把自己的标志经 `promptContext.flags` 递进来（`assembleAgentPrompt` 的
 * `extraFlags`）。**留在这里反而是错的**：`assembleAgentPrompt` 里核心标志压过
 * 附加标志，于是一个已经搬走的块留在这张表里，它的判定恒为假且**压掉**插件自己给的
 * 那个真值——现象是"装了插件，提示词里那一节永远不出现"，而没有任何一处报错。
 * 审批、各插件能力与可复用指令能力搬出去时，都是照这条把自己那一行删掉的。
 *
 * ## 这张表曾经空了，现在有一个
 *
 * 能力块搬走之后，core 自己的 `prompts/` 下一度没有任何一个带 `when` 的节。
 * `readOnly` 是收缩到底之后**长回来的第一个**，而它长在 core 是对的：
 * 沙箱模式不是任何能力块的概念，它是**运行本身的属性**（`resolveSandboxPolicy`
 * 解析出来的那个值），而且用户直接对话的那个 agent 与派出去的派生运行同样会撞上它。
 * 放进任何一个插件，一台没装那个插件的机器上只读运行就不再说话了。
 *
 * 闭集的判据一字未改（"core 自己 `prompts/` 里用到的那些"），
 * 由 `test/composition/prompt-flag-parity.test.ts` 逐字比对。
 */
export const PROMPT_FLAG_NAMES = ['readOnly', 'deferredCapabilities'] as const;

export type PromptFlagName = (typeof PROMPT_FLAG_NAMES)[number];

/** 标志全部显式声明。缺键与「值为假」不是一回事。 */
export type PromptFlags = Record<PromptFlagName, boolean>;

/**
 * 翻译入参。字段与 `AgentConfig` / `ToolSuiteConfig` 同名同义，抽成窄接口是为了让
 * 本函数不必拖进整份运行配置。
 */
export interface PromptCapabilityConfig {
  readonly tools?: readonly { readonly name: string }[] | undefined;
  readonly extraTools?: readonly { readonly name: string }[] | undefined;
  /**
   * **已经解析过的**沙箱模式（`ToolSuite.policy.mode`），不是 `AgentConfig` 上那三个
   * 原始字段中的任何一个。
   *
   * 必须是解析后的那个值：优先级是 `approvedMode > sessionMode > deploymentMode`，
   * 拿其中任何一档去判，都会在另外两档有值时说出与真实边界相反的话。
   *
   * **可缺省，缺省即不表态**（`readOnly: false`）。理由不是图省事：这个标志决定的是
   * "要不要多说一句话"，而不是"允不允许写"——真正的闸在 `guardWriteMode`，它没有
   * 缺省、也不看这里。缺省成真会让每一个不传模式的调用方（今天全是用例）都收到一段
   * 关于自己没有的限制的提示词，那才是骗模型。
   */
  readonly mode?: SandboxMode | undefined;
  /**
   * 本次运行激活的延迟加载组数（`composition/deferred-tools.ts`）。缺省即零：
   * 索引那一节不出现。它与 `readOnly` 同理是**运行本身的属性**，不是任何插件的概念。
   */
  readonly deferredCapabilityCount?: number | undefined;
}

/**
 * 把本次运行装了哪些能力翻译成装配标志。
 *
 * **此处是唯一判定**：任何第二份「if 装了 X 则 flags.X = true」都会与这里漂移。
 *
 * `readOnly` 刻意**不自己写判据**，而是问 `tools/guard.ts` 的 `allowsWrite`——
 * 那正是把 `Write` / `Edit` 拒掉的同一个谓词。提示词说的与闸真正做的必须永远一致：
 * 各写一份的话，往 `WRITE_ALLOWING_MODES` 里加一个模式就会得到一段说"你写不了"
 * 却其实写得了的提示词，而没有任何一处会报错
 * （`test/composition/read-only-prompt.test.ts` 按模式全集比对这一条）。
 */
export function promptFlagsOf(config: PromptCapabilityConfig): PromptFlags {
  return {
    readOnly: config.mode !== undefined && !allowsWrite(config.mode),
    deferredCapabilities: (config.deferredCapabilityCount ?? 0) > 0,
  };
}
