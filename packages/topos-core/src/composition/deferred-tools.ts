/**
 * 延迟加载能力（`openspec/changes/topos-deferred-capabilities`）：组、激活判据与退回常驻。
 *
 * ## 为什么延迟工具一开始就在可执行全集里
 *
 * 审批闸门、工具类别、展示回执、展示物化恢复，全都在运行开始时**按工具名快照**
 * （`composition/agent.ts`）。延迟工具若展开时才加入全集，这些快照里就没有它——卡片缺元数据、
 * 审批按未知工具裁决。于是全集照旧，只让「广告给模型的那张表」成为可变子集
 * （循环侧见 `loop/tool-advertising.ts`，本次运行的状态见 `deferred-runtime.ts`）。
 *
 * ## 组是纯数据
 *
 * core 不认识任何具体插件：组只有键、标题、摘要、所有者、工具名与节 id。来源今天是组合根
 * 从插件 manifest 汇总，日后可以是运行贡献追加（每台按需连接的外部服务器一组）。
 *
 * ## 声明写错不能无声，但只影响写错的那一组
 *
 * 组合根交来的组按理已经校验过（`@topos/plugin-runtime` 的 `resolveDeferredToolGroups`）。
 * 这里仍留防御检查，但**只降级不抛错**：出问题的组退回常驻加载（工具照常从第一步起在表上、
 * 节照常进系统提示词），原因随首条 `run.tools` 的 `deferredFallbacks` 落盘（记账事件，不进对话流，
 * 同一会话里同组同原因只记一次，见 `deferred-session.ts`）。
 */
import type { Tool } from '../tools/types.js';

/** 一组可延迟加载的能力。 */
export interface DeferredToolGroup {
  /** 组名短词：进加载工具的入参枚举与会话日志。 */
  readonly key: string;
  readonly title: string;
  /** 索引行里的一句话。 */
  readonly summary: string;
  /** 所有者（插件 id）。只认 `tool.owner` 与节的 `owner` 等于它的那些。 */
  readonly owner: string;
  readonly toolNames: readonly string[];
  /** 所有者提示词目录里的节 id。 */
  readonly sectionIds: readonly string[];
}

/** 一组退回常驻加载的原因（写进 `run.tools.deferredFallbacks` 的形状）。 */
export interface DeferredGroupFallback {
  readonly key: string;
  readonly owner: string;
  readonly reason: string;
}

/**
 * 组合根汇总时就退回的组（今天只有跨插件撞名）。带着整组交过来：要不要留痕看这一组的工具
 * 在不在本次运行的最终工具表上，而那张表只有 core 知道。
 */
export interface DeferredGroupRejection {
  readonly group: DeferredToolGroup;
  readonly reason: string;
}

/** 平台的加载工具名。领域中性：它加载的是「能力」，不认识任何一组。 */
export const LOAD_CAPABILITY_TOOL_NAME = 'load_capability';

/** 本次运行里真正激活的一组：所有者在最终工具表里确有的那几件工具。 */
export interface ActiveDeferredGroup {
  readonly group: DeferredToolGroup;
  readonly toolNames: readonly string[];
}

export interface DeferralOptions {
  /** 有专家白名单的运行不延迟（D3）。 */
  readonly whitelisted: boolean;
  /** 系统提示词由宿主自己写的运行不延迟：没有索引行，模型无从知道有什么可加载。 */
  readonly systemPrompt: boolean;
}

export interface DeferralPlan {
  readonly active: readonly ActiveDeferredGroup[];
  readonly fallbacks: readonly DeferredGroupFallback[];
}

function conflictsOf(groups: readonly DeferredToolGroup[]): ReadonlyMap<string, readonly string[]> {
  const owners = new Map<string, string[]>();
  for (const group of groups) {
    owners.set(group.key, [...(owners.get(group.key) ?? []), group.owner]);
  }
  return new Map([...owners].filter(([, claimants]) => claimants.length > 1));
}

function fallbackOf(group: DeferredToolGroup, reason: string): DeferredGroupFallback {
  return { key: group.key, owner: group.owner, reason };
}

/**
 * 哪些组在本次运行激活。**判据只看最终工具表**（白名单裁剪之后）：该组的所有者在表上
 * 至少还有一件组内工具。零工具即不激活（不是错误，不留痕）——「某种状态下插件不贡献这批
 * 工具」由插件自己的贡献逻辑决定，延迟机制不读任何插件标志，判据因此各自唯一。
 *
 * 退回常驻（留痕）的两种：组名撞车（撞车的各方都退）；表上已有一件同名的加载工具
 * （平台工具装不上，一组都延迟不了）。
 */
function presentIn(tools: readonly Tool[], group: DeferredToolGroup): readonly string[] {
  return tools
    .filter((tool) => tool.owner === group.owner && group.toolNames.includes(tool.name))
    .map((tool) => tool.name);
}

export function planDeferral(
  tools: readonly Tool[],
  groups: readonly DeferredToolGroup[],
  rejections: readonly DeferredGroupRejection[],
  options: DeferralOptions,
): DeferralPlan {
  // 不延迟的运行（白名单、宿主自写系统提示词）一条都不记：它们本来就没打算延迟任何东西。
  if (options.whitelisted || !options.systemPrompt) {
    return { active: [], fallbacks: [] };
  }
  // 组合根退回的组只在它的工具确实在本次最终表上时留痕：不在场的组退不退都与这次运行无关。
  const rejected = rejections
    .filter(({ group }) => presentIn(tools, group).length > 0)
    .map(({ group, reason }) => fallbackOf(group, reason));
  const present = groups.flatMap((group) => {
    const toolNames = presentIn(tools, group);
    return toolNames.length === 0 ? [] : [{ group, toolNames }];
  });
  if (tools.some((tool) => tool.name === LOAD_CAPABILITY_TOOL_NAME)) {
    return {
      active: [],
      fallbacks: [
        ...rejected,
        ...present.map(({ group }) =>
          fallbackOf(group, `工具表里已有同名工具 ${LOAD_CAPABILITY_TOOL_NAME}，加载工具装不上`),
        ),
      ],
    };
  }
  const conflicts = conflictsOf(groups);
  return {
    active: present.filter(({ group }) => !conflicts.has(group.key)),
    fallbacks: [
      ...rejected,
      ...present
        .filter(({ group }) => conflicts.has(group.key))
        .map(({ group }) =>
          fallbackOf(
            group,
            `组名 ${group.key} 同时由 ${(conflicts.get(group.key) ?? []).join('、')} 声明`,
          ),
        ),
    ],
  };
}
