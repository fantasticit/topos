/**
 * 主题能力接进一次运行的那几样：配置键、提示词标志、工具贡献。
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

/**
 * `58-app-theme.md` 那一节的装配标志名。
 *
 * 标志名只能是 `[A-Za-z_][A-Za-z0-9_.]*`（core 的 `FLAG_CONDITION`），因此是 `appTheme`
 * 而不是 `app-theme`——写成带横杠的，`when` 那一行会在装配期抛 `INVALID_CONDITION`。
 */
export const APP_THEME_PROMPT_FLAG = 'appTheme';

/** 带 `extensions` 口袋的配置。core 一个键都不解释，能力块自己来取。 */
export interface AppThemeHostConfig {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}

/** 取本包那一份配置。没给即整块不装（没有工具、提示词里也不会提外观）。 */
export function appThemeConfigOf(config: AppThemeHostConfig): AppThemeConfig | undefined {
  return config.extensions?.[APP_THEME_CONFIG_KEY] as AppThemeConfig | undefined;
}

/**
 * 交给 `promptContext.flags` 的那一条。
 *
 * 与工具面读的是**同一份配置**，因此两面不可能分岔：没给配置的机器上标志为假，
 * 那一节一个字都不进提示词，而工具表里也确实一件都没有。组合根把它并进自己那份
 * flags 即可，不必也不该自己去判断这个布尔。
 */
export function appThemePromptFlags(config: AppThemeHostConfig): Readonly<Record<string, boolean>> {
  return { [APP_THEME_PROMPT_FLAG]: appThemeConfigOf(config) !== undefined };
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
