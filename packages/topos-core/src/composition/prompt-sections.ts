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

/**
 * 清单变量的兜底值。
 *
 * `28-skills.md` 与 `34-subagent.md` 里的 `{{skillCatalog}}` / `{{expertCatalog}}` 由
 * `agent.ts` 按本次工作区的来源填。而**装配入口不止那一条路**：库的其它调用方、
 * 插件、以及一批直接调本函数的用例都不经过它。`renderTemplate` 对缺变量是抛错
 * （那是对的——把 `{{x}}` 原样发给模型更糟），于是没有兜底时，任何一个没填的
 * 调用点都会让整份系统提示词装不出来。
 *
 * 兜底的措辞**说的是状态本身**，不是一句空话：模型据此知道"不是我没找到，
 * 是这次装配没提供清单"，而不是对着一段没头没尾的空白猜。
 */
const CATALOG_FALLBACK: Readonly<Record<string, string>> = Object.freeze({
  skillCatalog: '（本次装配没有提供技能清单。）',
  expertCatalog: '（本次装配没有提供专家清单。）',
});

export interface AssembleAgentPromptOptions {
  readonly fs: PromptFileSystem;
  readonly core: readonly PromptSection[];
  readonly optionalDir: string;
  readonly expertSections?: readonly string[] | undefined;
  readonly flags: PromptFlags;
  readonly vars: Readonly<Record<string, string>>;
  readonly extraFlags?: Readonly<Record<string, boolean>> | undefined;
}

/**
 * 组合根的装配入口：核心节 + 过滤后的可选节 → `assemblePrompt`。
 * 七个能力标志由调用方传入（必须来自 `promptFlagsOf`），调用方额外的插件标志可叠加，
 * 但不能覆盖这七个——能力清单与提示词清单不许悄悄脱节。
 */
export async function assembleAgentPrompt(
  options: AssembleAgentPromptOptions,
): Promise<AssembledPrompt> {
  const optional = await pickOptionalPromptSections({
    fs: options.fs,
    optionalDir: options.optionalDir,
    requested: options.expertSections,
    coreIds: new Set(options.core.map((section) => section.id)),
  });
  return assemblePrompt([...options.core, ...optional], {
    flags: { ...options.extraFlags, ...options.flags },
    // 清单变量兜底，见 `CATALOG_FALLBACK`。调用方给的值排在后面，**它说了算**。
    vars: { ...CATALOG_FALLBACK, ...options.vars },
  });
}
