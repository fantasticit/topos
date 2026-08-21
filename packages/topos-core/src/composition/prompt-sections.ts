/**
 * 装配前过滤：主目录的节全传，`optional/` 只传专家点名的那些。
 *
 * 能力节住在主目录，因此专家挑不掉——清单里写上能力节 id 是配置错误，不是静默忽略。
 * 过滤发生在调用 `assemblePrompt` 之前，不经 flags（节 id 允许短横，标志名不允许）。
 */
import { assemblePrompt, loadPromptSections } from '../prompt/index.js';
import type { AssembledPrompt, PromptFileSystem, PromptSection } from '../prompt/index.js';

import { CompositionError } from './errors.js';
import type { PromptFlags } from './prompt-flags.js';
import { PROMPT_VAR_NAMES, type PromptVars } from './prompt-vars.js';

export interface PickOptionalSectionsOptions {
  readonly fs: PromptFileSystem;
  readonly optionalDir: string;
  readonly requested: readonly string[] | undefined;
  readonly coreIds: ReadonlySet<string>;
}

/**
 * 按专家清单从 optional 目录挑节。未给清单即不读这个目录——今天的调用方一个字不改
 * 也不该为此多出若干角色节。
 */
export async function pickOptionalPromptSections(
  options: PickOptionalSectionsOptions,
): Promise<readonly PromptSection[]> {
  const requested = options.requested ?? [];
  if (requested.length === 0) {
    return [];
  }
  for (const id of requested) {
    if (options.coreIds.has(id)) {
      throw new CompositionError(
        'CAPABILITY_SECTION_NOT_PICKABLE',
        `提示词节 ${id} 由能力决定、不由配置挑选`,
      );
    }
  }
  const loaded = await loadPromptSections(options.fs, options.optionalDir);
  const byId = new Map(loaded.map((section) => [section.id, section]));
  return requested.map((id) => {
    const section = byId.get(id);
    if (section === undefined) {
      throw new CompositionError(
        'OPTIONAL_SECTION_NOT_FOUND',
        `optional/ 下没有名为 ${id} 的提示词节`,
      );
    }
    return section;
  });
}

export interface AssembleAgentPromptOptions {
  readonly fs: PromptFileSystem;
  readonly core: readonly PromptSection[];
  readonly optionalDir: string;
  readonly expertSections?: readonly string[] | undefined;
  readonly flags: PromptFlags;
  /** 核心闭集的取值。**必须来自 `promptVarsOf`**——兜底也只在那一处。 */
  readonly vars: PromptVars;
  readonly extraFlags?: Readonly<Record<string, boolean>> | undefined;
  /**
   * 插件贡献的模板变量。与 `extraFlags` 是同一条路、同一道闸：
   * 核心那份排在后面因而说了算，重名当场拒绝（`assertNoShadowedVars`）。
   */
  readonly extraVars?: Readonly<Record<string, string>> | undefined;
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
 * 组合根的装配入口：核心节 + 过滤后的可选节 → `assemblePrompt`。
 * 七个能力标志与六个模板变量由调用方传入（必须分别来自 `promptFlagsOf` /
 * `promptVarsOf`），调用方额外的插件标志与变量可叠加，但**不能与闭集重名**——
 * 重名的那一份会被核心压掉，见 `assertNoShadowedFlags` / `assertNoShadowedVars`。
 */
export async function assembleAgentPrompt(
  options: AssembleAgentPromptOptions,
): Promise<AssembledPrompt> {
  assertNoShadowedFlags(options);
  assertNoShadowedVars(options);
  const optional = await pickOptionalPromptSections({
    fs: options.fs,
    optionalDir: options.optionalDir,
    requested: options.expertSections,
    coreIds: new Set(options.core.map((section) => section.id)),
  });
  return assemblePrompt([...options.core, ...optional], {
    flags: { ...options.extraFlags, ...options.flags },
    // 与标志同一个合并写法、同一条理由：**核心排在后面，核心说了算**。
    vars: { ...options.extraVars, ...options.vars },
  });
}
