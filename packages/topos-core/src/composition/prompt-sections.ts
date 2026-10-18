/**
 * 组合根的装配入口：核心节 + 两道重名闸 + 外来正文的按名替换 → `assemblePrompt`。
 *
 * ## 这里曾经还有一条路，`topos-expert-market` 第 3 步把它删了
 *
 * 从前 `ExpertConfig.promptSections` 可以从 `prompts/optional/` 里**多挑几节进来**
 * （追加），与本文件今天保留的 `overrides`（**替换**）并存。删掉它的三条理由：
 *
 *  1. **它是一条死机制。** `prompts/optional/` 是空的（只有 `.gitkeep`）、八位内置
 *     专家没有一个声明它、`optionalDir` 被硬编码成包内目录——工作区、用户目录、
 *     插件都放不进东西。零资产、零声明者、零可扩展点。
 *  2. **两条路并存要一条"谁赢"的裁决，而那条裁决没人写得出。** 一个专家同时用
 *     两样时该听哪一份人格，答案只能写在代码里，任何配置都看不出来。
 *  3. **并存的失败形态正是覆盖机制要防的那一个。** optional 节的 order 由它自己的
 *     frontmatter 说了算，装配这条路上**不过 `assertOrderAllowed`**：一份
 *     `id: role` / `order: 5` 的 optional 节会紧挨着 persona 追加第二段身份，
 *     id 不同、order 合法、装配成功、零报错——`prompt/override.ts` 文件头描述的
 *     失败形态，一字不差。留着它等于在替换机制旁边留一条通往同一个坑的小路。
 *
 * 于是本模块只剩两道闸和一次转发。**两道闸都判"名字"不判"取值"**，理由见各自注释。
 */
import { assemblePrompt, renderSections } from '../prompt/index.js';
import type {
  AssembledPrompt,
  PromptContext,
  PromptSection,
  PromptSectionOverride,
} from '../prompt/index.js';

import { CompositionError } from './errors.js';
import type { PromptFlags } from './prompt-flags.js';
import { PROMPT_VAR_NAMES, type PromptVars } from './prompt-vars.js';

export interface AssembleAgentPromptOptions {
  readonly core: readonly PromptSection[];
  readonly flags: PromptFlags;
  /** 核心闭集的取值。**必须来自 `promptVarsOf`**——兜底也只在那一处。 */
  readonly vars: PromptVars;
  readonly extraFlags?: Readonly<Record<string, boolean>> | undefined;
  /**
   * 插件贡献的模板变量。与 `extraFlags` 是同一条路、同一道闸：
   * 核心那份排在后面因而说了算，重名当场拒绝（`assertNoShadowedVars`）。
   */
  readonly extraVars?: Readonly<Record<string, string>> | undefined;
  /**
   * 外来正文按名替换掉的那几节（今天白名单只有 `persona`）。
   *
   * **这是专家把自己的人格装进系统提示词的唯一一条路。** 替换而不是追加：追加的
   * 形态实测必然漂移（原来的身份仍在，两套指令打架），且不响。
   */
  readonly overrides?: readonly PromptSectionOverride[] | undefined;
}

/**
 * 两份标志**重名即拒**（`test/composition/prompt-flag-parity.test.ts`）。
 *
 * 合并写法是 `{ ...extraFlags, ...flags }`——**核心排在后面，核心说了算**。这在
 * "插件不许改写核心能力清单"这件事上是对的，但它有一个不响的失败形态：一块能力
 * 搬进插件之后，若它的标志还留在 `PROMPT_FLAG_NAMES` 里，核心那份判定恒为假并且
 * **压掉**插件递进来的真值——现象只有一个，"装了插件那一节永远不出现"，
 * 没有任何一处报错，也没有任何一条用例会红。
 *
 * 于是这道闸把它变响。**判据是名字不是取值**：只在值不同时才拒的话，这道闸的
 * 生效时机就取决于某一次运行的具体配置，而核心那一侧的判定条件是活的，
 * 今天同值不代表明天同值。
 */
function assertNoShadowedFlags(options: AssembleAgentPromptOptions): void {
  const shadowed = Object.keys(options.extraFlags ?? {}).filter((name) =>
    Object.hasOwn(options.flags, name),
  );
  if (shadowed.length === 0) {
    return;
  }
  throw new CompositionError(
    'PROMPT_FLAG_SHADOWED',
    `装配标志重名：${shadowed.join(' / ')} 同时来自核心闭集与调用方。` +
      '核心那一份会赢，而结果是那几节静静地不出现——' +
      '能力块搬出 core 时必须把自己那一行从 PROMPT_FLAG_NAMES 里删掉。',
  );
}

/**
 * 变量那一道闸。**与 `assertNoShadowedFlags` 逐字同构，只是判据换成变量的闭集。**
 *
 * 两处刻意不同的地方，各有理由：
 *
 *  - 判据取 `PROMPT_VAR_NAMES` 而不是 `Object.hasOwn(options.vars, …)`。标志那边
 *    两者等价（`PromptFlags` 就是闭集本身），变量这边不等价——`vars` 的类型虽然
 *    钉在闭集上，但一个宿主完全可以多塞几个键进去而 TS 不拦（宽对象赋给窄类型的
 *    老问题）。看名单不看这一次传了什么，闸才不随调用方的手抖而松动。
 *  - 错误文案点出的是"哪个变量"，与标志那条同样的理由：不点名的话排障还是得靠
 *    对比两份 `system.prompt` 全文。
 */
function assertNoShadowedVars(options: AssembleAgentPromptOptions): void {
  const names: readonly string[] = PROMPT_VAR_NAMES;
  const shadowed = Object.keys(options.extraVars ?? {}).filter((name) => names.includes(name));
  if (shadowed.length === 0) {
    return;
  }
  throw new CompositionError(
    'PROMPT_VAR_SHADOWED',
    `模板变量重名：${shadowed.join(' / ')} 同时来自核心闭集与调用方。` +
      '核心那一份会赢，而结果是那几节照常渲染、事实被掏空——' +
      '能力块搬出 core 时必须把自己那几行从 PROMPT_VAR_NAMES 里删掉。',
  );
}

/**
 * 组合根的装配入口。
 *
 * 能力标志与模板变量由调用方传入（必须分别来自 `promptFlagsOf` / `promptVarsOf`），
 * 调用方额外的插件标志与变量可叠加，但**不能与闭集重名**——重名的那一份会被核心
 * 压掉，见 `assertNoShadowedFlags` / `assertNoShadowedVars`。
 *
 * **它是同步的。** 从前它 `async`，唯一的理由是要去盘上读 `prompts/optional/`；
 * 那条路删掉之后再留一个 Promise，就是在说一件不再为真的事。
 */
export function assembleAgentPrompt(options: AssembleAgentPromptOptions): AssembledPrompt {
  return assemblePrompt(options.core, contextOf(options), options.overrides ?? []);
}

function contextOf(options: AssembleAgentPromptOptions): PromptContext {
  assertNoShadowedFlags(options);
  assertNoShadowedVars(options);
  return {
    flags: { ...options.extraFlags, ...options.flags },
    // 与标志同一个合并写法、同一条理由：**核心排在后面，核心说了算**。
    vars: { ...options.extraVars, ...options.vars },
  };
}

/**
 * 用与 `assembleAgentPrompt` **同一份**合并后的上下文渲染另一批节（延迟加载的节正文）。
 * 上下文只在 `contextOf` 一处合成：两处各合一遍，迟早一处的核心值压过插件、另一处不压。
 */
export function renderAgentSections(
  options: AssembleAgentPromptOptions,
  sections: readonly PromptSection[],
): string {
  return renderSections(sections, contextOf(options));
}
