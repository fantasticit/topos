import type { RejectedSlashCommand } from '@/features/capabilities/model/plugin-command.js';

/**
 * 把一条被拒记录组成**说给用户听的那一句**（design §23.6「理由的文案」）。
 *
 * 句子由界面组，不用宿主那句 `reason`：后者里是包级标识，而且它的「下一步」不知道
 * 这一条被画在哪一组里——同一个「停用」，从「可配置的插件」组看是「在下方「插件状态」
 * 一组中」，从「插件状态」组看是「在本组中」。
 *
 * 下一步**只指向页面上真实存在的动作**：能停用的一方（「插件状态」卡上有「停用」按钮）
 * 才被点名；没有可执行动作时（声明不合法、对方固定启用或由部署策略管理、对方无法识别）
 * 写更新应用或联系管理员——应用内没有更新入口（桌面壳的 `check_update` 恒为假、
 * 界面零调用者），所以只能说「更新到最新版本」，指不到一个按钮。
 */

/** 显示名称解析不到时的一律写法。**不得回落成插件 id。** */
export const UNKNOWN_PLUGIN_TITLE = '未识别的插件';

/** 页面上找得到的那一方：叫什么、能不能在本页停用。 */
export interface RejectionParty {
  /** 按当前 catalog 解析出的显示名称；解析不到是 `undefined`。 */
  readonly title?: string | undefined;
  /** 「插件状态」卡上有可用的「停用」按钮。 */
  readonly canDisable: boolean;
}

/** 一条摆到卡上的被拒命令：命令名与已经组好的理由。 */
export interface ShownRejection {
  readonly key: string;
  readonly name: string;
  readonly reason: string;
}

/** 这一条挂在哪儿（design §23.6「归属」三档）。 */
export type RejectionPlacement = 'catalog' | 'capability' | 'orphan';

export interface RejectionContext {
  readonly placement: RejectionPlacement;
  partyOf(pluginId: string): RejectionParty;
}

const NO_ACTION = '请将应用更新到最新版本；如仍未生效，请联系管理员。';

function titleOf(party: RejectionParty): string {
  return party.title ?? UNKNOWN_PLUGIN_TITLE;
}

function quoted(titles: readonly string[]): string {
  return titles.map((title) => `「${title}」`).join('、');
}

/** 停用按钮所在的位置：它们都在「插件状态」一组。 */
function whereToDisable(placement: RejectionPlacement): string {
  return placement === 'capability' ? '在本组中' : '在下方「插件状态」一组中';
}

function pluginConflictReason(one: RejectedSlashCommand, context: RejectionContext): string {
  if (one.counterparts.length === 0) {
    return `该插件重复声明了同名命令，因此未生效；该插件的其余功能不受影响。${NO_ACTION}`;
  }
  const self = context.partyOf(one.pluginId);
  const others = one.counterparts.map((id) => context.partyOf(id));
  const everyone = [self, ...others];
  const pair = others.length === 1;
  const intro =
    `与${quoted(others.map(titleOf))}冲突：${pair ? '两个' : '多个'}插件提供了同名命令，` +
    '因此都未生效。';
  const fixed = everyone.filter((party) => !party.canDisable);
  const where = whereToDisable(context.placement);
  if (fixed.length === 0) {
    return pair
      ? `${intro}${where}停用其中一个后，另一个插件的此命令即可生效。`
      : `${intro}${where}只保留其中一个、停用其余插件后，保留的那一个插件的此命令即可生效。`;
  }
  if (fixed.length === 1 && fixed[0] !== undefined) {
    const disablers = everyone.filter((party) => party.canDisable).map(titleOf);
    return `${intro}${where}停用${quoted(disablers)}后，「${titleOf(fixed[0])}」的此命令即可生效。`;
  }
  return `${intro}${quoted(fixed.map(titleOf))}无法在本页停用。${NO_ACTION}`;
}

function reservedConflictReason(one: RejectedSlashCommand, context: RejectionContext): string {
  const owners = one.counterparts.map((id) => context.partyOf(id));
  const titles = owners.length === 0 ? [UNKNOWN_PLUGIN_TITLE] : owners.map(titleOf);
  const intro = `该名称已由${quoted(titles)}保留，系统无法判断应执行哪一项，因此未生效。`;
  if (owners.length > 0 && owners.every((party) => party.canDisable)) {
    return `${intro}如需使用此命令，请${whereToDisable(context.placement)}停用${quoted(titles)}。`;
  }
  return `${intro}${quoted(titles)}无法在本页停用；如需使用此命令，${NO_ACTION}`;
}

function bodyOf(one: RejectedSlashCommand, context: RejectionContext): string {
  if (one.code === 'builtin-conflict') {
    return `与内置命令重名，因此未生效。内置的「/${one.name}」不受影响，仍可正常使用，无需处理。`;
  }
  if (one.code === 'reserved-conflict') {
    return reservedConflictReason(one, context);
  }
  if (one.code === 'plugin-conflict') {
    return pluginConflictReason(one, context);
  }
  return `该命令的声明不完整或不符合要求，因此未生效；该插件的其余功能不受影响。${NO_ACTION}`;
}

/** 一条被拒记录的完整理由。挂在组尾无主卡时先说明它由谁提供。 */
export function rejectionReasonOf(one: RejectedSlashCommand, context: RejectionContext): string {
  const body = bodyOf(one, context);
  if (context.placement !== 'orphan') {
    return body;
  }
  return `由「${titleOf(context.partyOf(one.pluginId))}」提供。${body}`;
}
