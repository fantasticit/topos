/**
 * 子代理插件**往运行时里挂东西的那一处**：只有一条——`subagent.report` 的投影规则。
 *
 * ## 为什么这里没有拦截器
 *
 * 本包那条拦截器（步首排空收件箱）是**运行级**的：钩子必须闭着这次装配造出来的那**一个**
 * 收件箱实例，而那个实例只有 `createAgent` 里才有。于是它由 `runtime.ts` 的派生运行扩展
 * 在安装时交出来，`attachRunInterceptors` 的 `extra` 收下它——**座次仍在 core 那张公示表
 * 里**（`RUN_INTERCEPTOR_ORDERS['subagent-inbox']`），排进同一份 order。
 *
 * ## 为什么是 import 副作用
 *
 * 与 core 的 `session/model-visible.ts` 同一条理由：注册表与它的内容分家，就会出现
 * "谁先 import 决定表里有没有东西"的加载顺序地雷，而地雷不会有任何东西报错。
 * 这里反过来把它焊死：**引了这个包，规则就已经在表里**。
 */
import { registerModelVisibleEvent } from '@topos/core/extension';
import type { Disposer } from '@topos/core';

import { SUBAGENT_REPORT_EVENT, projectSubagentReport } from './events.js';

const disposers: Disposer[] = [
  registerModelVisibleEvent(SUBAGENT_REPORT_EVENT, projectSubagentReport),
];

/** 把本包注册进运行时的东西全部摘掉。**幂等**，给用例用。 */
export function uninstallSubagent(): void {
  for (const off of disposers.splice(0)) {
    off();
  }
}
