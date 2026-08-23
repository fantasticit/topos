/**
 * `ExpertConfig` → 一份专家配置的 JSON 文本。`parse.ts` 的反方向。
 *
 * ## 为什么它现在存在，以及那条"只读"怎么处置
 *
 * `types.ts` 从前写着「专家由用户与插件提供，**运行时不写它**」。用户实测撞到的
 * 正是这条的代价：「团队成员都是已有的专家，这样限制了模型能力」——模型只能在包自带
 * 的那八个里挑人，凑不出一个当下这件事真正需要的角色。
 *
 * 放开它**不推翻**那条裁决背后的理由（团队与专家都要可审计），因为写出去的是一份
 * **落在工作区里的配置文件**：可版本化、可 diff、可被用户改掉或删掉，与人手写的那份
 * 没有任何区别；而产出 `ExpertConfig` 的入口**仍然只有 `parseExpertConfig(text)`**。
 * 变的只是"谁写这份文本"——从"只能是人"放宽到"人或模型"，与 `team/serialize.ts`
 * 对 P7 那条裁决的处置一字不差。
 *
 * ## 表达不出来的当场拒
 *
 * 与团队那一侧同一条规矩：写出去再让解析器报错是最坏的选择——用户看到的是
 * "我建的专家用不了"，而现场（谁写的、写了什么）早就不在了。
 *
 * 这里比解析**更严**的只有一处：空的工具白名单。解析放行它（它只管字段类型），
 * 但一个一个工具都没有的专家不是"更安全"，是"根本干不了活"，而这种配置只会以
 * 一次跑不动的子代理收场。
 */
import { isSafePathSegment } from '../scope/paths.js';

import { assertToolsDisjoint } from './parse.js';
import { ExpertError, type ExpertConfig } from './types.js';

function invalid(message: string): ExpertError {
  return new ExpertError('expert-invalid', message);
}

/** 文件名即专家名：一个没被拦住的 `../` 在写这一侧是覆盖任意文件，不只是读到它。 */
function assertName(name: string): string {
  if (!isSafePathSegment(name)) {
    throw invalid(
      `专家名 ${JSON.stringify(name)} 不合法：不得含路径分隔符或首尾空白——文件名即专家名`,
    );
  }
  return name;
}

/**
 * 描述要**一行**：它进的是专家清单（模型据它选人），一行一个专家。
 * 带换行的描述会把那份清单撑成一片没人读得下去的东西。
 */
function assertDescription(value: string, name: string): string {
  const trimmed = value.trim();
  if (trimmed === '') {
    throw invalid(`专家 ${name} 的描述是空的；模型据它选人，缺了它这个专家就是个名字`);
  }
  if (/[\r\n]/.test(value)) {
    throw invalid(
      `专家 ${name} 的描述里有换行，而它要在专家清单里占一行：${JSON.stringify(value)}`,
    );
  }
  return trimmed;
}

function assertTools(tools: readonly string[], name: string): readonly string[] {
  if (tools.length === 0) {
    throw invalid(`专家 ${name} 的工具白名单是空的；那不是一个更安全的专家，是一个干不了活的专家`);
  }
  return tools;
}

/**
 * 展示面那七栏（`topos-expert-market` D1）。
 *
 * **缺席的一栏都不写出去**：写一个空串出去，解析那一侧会把它读成"没写"
 * （`localizedTextOf` 对空串的口径），于是往返多一个字段少一个值——两边看起来都对，
 * 而 diff 上凭空多出七行。回退一律留给 `display.ts`，序列化只搬运声明。
 */
function displayBody(config: ExpertConfig): Record<string, unknown> {
  return {
    ...(config.displayName === undefined ? {} : { displayName: config.displayName }),
    ...(config.profession === undefined ? {} : { profession: config.profession }),
    ...(config.displayDescription === undefined
      ? {}
      : { displayDescription: config.displayDescription }),
    ...(config.avatar === undefined ? {} : { avatar: config.avatar }),
    ...(config.tags === undefined ? {} : { tags: config.tags }),
    ...(config.quickPrompts === undefined ? {} : { quickPrompts: config.quickPrompts }),
    ...(config.category === undefined ? {} : { category: config.category }),
  };
}

/**
 * 把一份专家配置写成 JSON 文本。
 *
 * 写得出去的，`parseExpertConfig` 一定读得回来（`test/expert/serialize.test.ts` 的
 * 往返用例）；读不回来的，这里抛 `expert-invalid` 而不是产出一份坏文件。
 *
 * **缺省一个都不填**：`mode` 缺省成 `read-only` 只发生在 `resolve.ts` 一处。
 * 在这里顺手补上，往返就会长出一个原配置里没有的字段，而那正是"两处缺省"的开端。
 */
export function serializeExpertConfig(config: ExpertConfig): string {
  const name = assertName(config.name);
  // 两栏不许有交集：判据与解析共用一处，否则写得出去的东西读不回来。
  assertToolsDisjoint(config.tools, config.optionalTools, name);
  const body = {
    name,
    description: assertDescription(config.description, name),
    tools: assertTools(config.tools, name),
    ...displayBody(config),
    ...(config.optionalTools === undefined ? {} : { optionalTools: config.optionalTools }),
    ...(config.tier === undefined ? {} : { tier: config.tier }),
    ...(config.mode === undefined ? {} : { mode: config.mode }),
  };
  // 两个空格缩进 + 末尾换行：与 `assets/experts/*.json` 一致，人改得动、diff 看得清。
  return `${JSON.stringify(body, null, 2)}\n`;
}
