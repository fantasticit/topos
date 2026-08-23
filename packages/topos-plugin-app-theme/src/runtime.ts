/**
 * 主题能力接进一次运行的那两样：配置键、工具贡献。
 *
 * **没有提示词那一样，那是刻意的。** 本包此前还带一节 `58-app-theme.md`（装配出来
 * 920 字符），而它逐句都能在四件工具自己的描述与入参说明里找到同义的一句。系统提示词
 * 每一轮都发，工具描述也是——同一句话写两遍，付两遍钱。判据见
 * `test/no-prompt-section.test.ts`：模型看见 `theme_save` / `theme_apply` 就知道自己
 * 改得动外观，不需要提示词再讲一遍「有什么可用」。
 *
 * **本模块拿到的一律是装配好的东西**：数据根、应答通道、广播回调、取图的那一手，
 * 全由组合根交进来。本包自己不去猜数据根在哪、不认识信封、不认识工作区边界。
 */
import type { Tool, ToolExtension } from '@topos/core';

import type { AppThemeConfig } from './config.js';
import { createAppThemeTools } from './tools.js';

/**
 * 主题装配在 `AgentConfig.extensions` / `ToolSuiteConfig.extensions` 里的键。
 *
 * **导出成常量**：组合根引它而不是抄 `'topos.appTheme'` 这个字面量——抄错的后果是
 * 整块主题安静地不装，没有任何一处报错。这是本仓能力块历史上真实发生过的事故形态。
 */
export const APP_THEME_CONFIG_KEY = 'topos.appTheme';

/** 带 `extensions` 口袋的配置。core 一个键都不解释，能力块自己来取。 */
export interface AppThemeHostConfig {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}

/** 取本包那一份配置。没给即整块不装（一件工具都没有）。 */
export function appThemeConfigOf(config: AppThemeHostConfig): AppThemeConfig | undefined {
  return config.extensions?.[APP_THEME_CONFIG_KEY] as AppThemeConfig | undefined;
}

/**
 * 交给 `ToolSuiteConfig.toolExtensions` 的那一条。
 *
 * **走 `toolExtensions` 而不是 `extraTools`**：后者是入参，组合根得在 `createToolSuite`
 * 之前把工具造出来；而这一条要读的 `extensions[APP_THEME_CONFIG_KEY]` 正是那份配置
 * 本身，它只有到求值时才拿得到（`ToolExtensionContext.config`）。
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
  return ({ config }): readonly Tool[] => {
    const theme = appThemeConfigOf(config as AppThemeHostConfig);
    return theme === undefined ? [] : createAppThemeTools(theme);
  };
}
