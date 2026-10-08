/**
 * 打开一个工作区时交给它的提示词目录：宿主自己那几个在前，发行 catalog 插件贡献的在后。
 *
 * **`host.ts` 的 `workspaceOf` / `createWorkspace` 两处调它，那是 `promptDirs` 在整个
 * 桌面端的唯一落点。**catalog 在宿主起来之前已经物化完，不存在「装配晚于工作区打开」，
 * 因此这里同步、不记账、不需要工作区 id。
 */
import type { PromptDirectory } from '@topos/core';

import { catalogPluginPromptsOf } from './catalog-plugin-prompts.js';
import type { ToposHost } from './host.js';
import { hostPromptDirs } from './user-prompt.js';

export function workspacePromptDirs(host: ToposHost): readonly PromptDirectory[] {
  return [...hostPromptDirs(host.process.home), ...catalogPluginPromptsOf(host).dirs];
}
