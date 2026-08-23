/**
 * 工作项插件**往运行时里挂东西的那一处**：投影规则 + 每步注入拦截器。
 *
 * ## 为什么是 import 副作用，而不是一个 `install()`
 *
 * 与 core 的 `session/model-visible.ts` / `composition/interceptors.ts` 同一条理由：
 * 注册表与它的内容分家，就会出现"谁先 import 决定表里有没有东西"的加载顺序地雷，
 * 而地雷不会有任何东西报错。这里反过来把它焊死：**引了这个包，规则就已经在表里**。
 * 组合根要做的只剩三件事——把配置放进 `extensions`、把工具贡献与派生运行扩展递进去、
 * 把提示词目录与标志接上。
 *
 * ## 装不装由配置说了算，注册本身无条件
 *
 * 拦截器**总是注册**，而它的 `attach` 在这次运行没配工作项时返回 `undefined`
 * ——那是 `RunInterceptor` 约定的"这次不装"。反过来做（按配置决定注册不注册）
 * 会让同一个进程里的两次运行共用一张全局表却要不同的答案。
 *
 * ## `work.injected` 的**类型**留在 core，**投影规则**在这里
 *
 * 那条事件已经冻进 v1、已经写进历史会话日志，搬走它等于改一次线上契约
 * （协调裁决一）。留在 core 的只有类型；发它的代码（`view.ts` 的 `injectWorkView`）
 * 与投影它的规则都在本包。
 */
import { registerModelVisibleEvent, registerRunInterceptor } from '@topos/core/extension';
import type { Disposer } from '@topos/core';

import { WORK_INJECTED_EVENT, projectWorkInjected } from './events.js';
import { workInjectionInterceptor } from './runtime.js';

const disposers: Disposer[] = [
  registerModelVisibleEvent(WORK_INJECTED_EVENT, projectWorkInjected),
  registerRunInterceptor(workInjectionInterceptor),
];

/** 把本包注册进运行时的东西全部摘掉。**幂等**，给用例用。 */
export function uninstallWork(): void {
  for (const off of disposers.splice(0)) {
    off();
  }
}
