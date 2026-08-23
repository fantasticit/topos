/**
 * 团队插件**往运行时里挂东西的那一处**：只有一条——`member.wakeup` 的投影规则。
 *
 * 本包不注册任何拦截器：它的两个钩子（成员唤醒的认领源、收场时等成员）都要闭着
 * **这次运行所在会话**那一份在飞名册，因此走的是派生运行扩展那条路
 * （`runtime.ts` 的 `teamAgentExtension`），不是进程级的拦截器表。
 *
 * 为什么是 import 副作用：与 core 的 `session/model-visible.ts` 同一条理由——
 * 注册表与它的内容分家，就会出现"谁先 import 决定表里有没有东西"的加载顺序地雷，
 * 而地雷不会有任何东西报错。**引了这个包，规则就已经在表里**。
 */
import { registerModelVisibleEvent } from '@topos/core/extension';
import type { Disposer } from '@topos/core';

import { MEMBER_WAKEUP_EVENT, projectMemberWakeup } from './events.js';

const disposers: Disposer[] = [registerModelVisibleEvent(MEMBER_WAKEUP_EVENT, projectMemberWakeup)];

/** 把本包注册进运行时的东西全部摘掉。**幂等**，给用例用。 */
export function uninstallTeam(): void {
  for (const off of disposers.splice(0)) {
    off();
  }
}
