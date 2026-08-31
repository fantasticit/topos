import type { KernelPluginRegistrar } from '@topos/core';
import type { ToposHost } from './host.js';
import { pluginOwnerEnabled } from './plugin-capability-filter.js';
import { pluginPromptFlag } from '@topos/core';

/**
 * 撞车时说给用户听的那一句。三段式：发生了什么、为什么、下一步。
 *
 * **下一步只指真实存在的动作**（停用其中一个包）：这一句会落到 sidecar 的留痕里，
 * 而那份留痕最终要能原样念给用户听。
 */
export function promptConflictReason(pluginIds: readonly string[], flag: string): string {
  const said = pluginIds.map((id) => `「${id}」`).join('、');
  return (
    `插件${said}提供的提示词未启用：它们的标识规范化之后完全相同（${flag}），` +
    '系统无法区分应当应用哪一份。请停用其中一个插件，另一个插件提供的提示词即可生效。'
  );
}

/**
 * 这一轮装上的那些插件各自的提示词标志。**撞车的两边都算作假。**
 *
 * 撞车的处置是"声明为假"而不是"根本不声明"：`when` 引用未声明的标志是
 * **fail-closed** 的（`UNKNOWN_FLAG` 让整份系统提示词当场装不出来），而用户装的
 * 那两个插件本身完全正常——把一次罕见的命名撞车升级成"这台机器一轮都跑不起来"，
 * 代价与它要防的东西完全不成比例。
 *
 * 挑一个算作真同样不行：那等于让"谁生效"取决于目录枚举顺序，换台机器就变，
 * 且没有任何一处报错。
 */
export function promptFlagsOf(
  loaded: Iterable<string>,
  announce: (flag: string, pluginIds: readonly string[]) => void,
): Record<string, boolean> {
  const byFlag = new Map<string, string[]>();
  for (const pluginId of loaded) {
    const flag = pluginPromptFlag(pluginId);
    byFlag.set(flag, [...(byFlag.get(flag) ?? []), pluginId]);
  }
  const flags: Record<string, boolean> = {};
  for (const [flag, pluginIds] of byFlag) {
    const clashed = pluginIds.length > 1;
    flags[flag] = !clashed;
    if (clashed) {
      announce(flag, pluginIds);
    }
  }
  return flags;
}

export async function promptFlagsFor(
  host: ToposHost,
  state: { readonly loaded: ReadonlySet<string>; readonly announcedClashes: Set<string> },
  capabilities: KernelPluginRegistrar['capabilities'],
): Promise<Readonly<Record<string, boolean>>> {
  const say =
    host.onPluginNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
  const enabled = await pluginOwnerEnabled(host, capabilities);
  const flags = promptFlagsOf(state.loaded, (flag, pluginIds) => {
    if (state.announcedClashes.has(flag)) {
      return;
    }
    state.announcedClashes.add(flag);
    for (const pluginId of pluginIds) {
      // **每个撞车方各一条**：插件页要按包把话摆到对应那一张卡片上，
      // 而一条合并留痕只挂得住其中一个包。
      say(
        `[topos-host] PLUGIN_PROMPT_CONFLICT ${pluginId}：${promptConflictReason(pluginIds, flag)}`,
      );
    }
  });
  for (const owner of state.loaded) {
    if (!enabled(owner)) {
      flags[pluginPromptFlag(owner)] = false;
    }
  }
  return Object.freeze(flags);
}
