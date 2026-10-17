/**
 * 主题能力接进一次运行的那两样：配置键、工具贡献。
 *
 * **没有提示词那一样，那是刻意的。** 本包此前还带一节 `58-app-theme.md`（装配出来
 * 920 字符），而它逐句都能在四件工具自己的描述与入参说明里找到同义的一句。系统提示词
 * 每一轮都发，工具描述也是——同一句话写两遍，付两遍钱。判据见
 * `test/no-prompt-section.test.ts`：模型看见 `theme_save` / `theme_apply` 就知道自己
 * 改得动外观，不需要提示词再讲一遍「有什么可用」。
 *
 * **本模块只消费通用运行上下文与平台能力**：数据根、工作区边界、中止信号和应答通道
 * 都来自 `ToolExtensionContext`；偏好读写与刷新通知来自稳定的客户端外观能力。
 */
import { readFile, stat } from 'node:fs/promises';

import { resolveWithinWorkspace, type Tool, type ToolExtension } from '@topos/core';
import { pluginClientAppearanceAccessOf } from '@topos/plugin-node-api';

import { type AppearanceSettings, type AppThemeConfig, type HeroSource } from './config.js';
import { heroMediaOf } from './hero-media.js';
import { MAX_HERO_BYTES } from './store.js';
import { createAppThemeTools } from './tools.js';
import { userThemesLocation } from './user-themes.js';

export function workspaceHeroSource(
  root: string,
  resolver: Parameters<typeof resolveWithinWorkspace>[2],
): HeroSource {
  return async (ref: string) => {
    const at = resolveWithinWorkspace(root, ref, resolver);
    const info = await stat(at);
    if (info.size > MAX_HERO_BYTES) {
      throw new Error(
        `${ref} 有 ${String(info.size)} 字节，超过壁纸上限 ${String(MAX_HERO_BYTES)}：换一张小的。`,
      );
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(at);
    } catch {
      return undefined;
    }
    const media = heroMediaOf(bytes);
    return media === undefined ? undefined : { bytes, mediaType: media.mediaType };
  };
}

/**
 * 交给 `ToolSuiteConfig.toolExtensions` 的那一条。
 *
 * **走 `toolExtensions` 而不是 `extraTools`**：后者是入参，组合根得在 `createToolSuite`
 * 之前把工具造出来；而这一条要读通用平台能力与本轮运行上下文，只有到求值时才拿得到。
 *
 * 这也正是把主题从宿主的 `extraTools` 搬进来之后**顺手修掉的一个真实事故形态**：
 * `extraTools` 是一个字段，技能安装与主题各写一个分支，后写的把前一个整个盖掉，
 * 而没有任何一处会报错——本宿主为它栽过一次。
 *
 * **本包没有 `register.ts`，因为它没有一处进程级注册**：不投影任何会话事件（换主题的
 * 结果以工具返回值进历史）、不挂任何运行拦截器。别的插件包有那份文件是因为它们真的
 * 要往全局表里挂东西；这里造一个空的只会让下一个人以为「插件都得有个 register」。
 */
export function appThemeToolExtension(): ToolExtension {
  return ({ run, config }): readonly Tool[] => {
    const appearance = pluginClientAppearanceAccessOf(config);
    if (appearance === undefined || config.ask === undefined) {
      return [];
    }
    const theme: AppThemeConfig = {
      themes: userThemesLocation(run.session.workspace.process, run.session.workspace.userId),
      ask: config.ask,
      signal: run.signal,
      appearance: {
        read: () => appearance.read() as AppearanceSettings,
        write: (patch) => appearance.write(patch as unknown as Readonly<Record<string, unknown>>),
      },
      onApplied: () => appearance.changed(),
      hero: workspaceHeroSource(
        run.session.workspace.scope.root,
        run.session.workspace.process.pathResolver,
      ),
    };
    return createAppThemeTools(theme);
  };
}
