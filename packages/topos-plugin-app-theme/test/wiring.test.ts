/**
 * **引这个包不等于装上了。**
 *
 * 与图像那两个插件包同一条纪律：本包一处进程级注册都没有（没有 `register.ts`，
 * 不投影会话事件、不挂运行拦截器），因此组合根必须显式做两件事，**缺一件的后果都
 * 不报错**：给配置键、挂工具贡献。
 *
 * **第三件（提示词目录与标志）已经不存在了**：那一节整节都是四件工具描述的同义复述，
 * 见 `no-prompt-section.test.ts`。于是「工具面与提示词面会不会分岔」这个问题也随之消失
 * ——只剩一个面，就没有第二个面能与它不一致。这一份因此只守配置键与工具面的联动。
 */
import { describe, expect, it } from 'vitest';

import type { ToolExtensionContext } from '@topos/core';

import { APP_THEME_TOOL_NAMES, type AppThemeConfig } from '@/config.js';
import { APP_THEME_CONFIG_KEY, appThemeConfigOf, appThemeToolExtension } from '@/runtime.js';

/** 一份最小可用的装配。真正的行为在别的用例里跑，这里只关心「装没装上」。 */
const CONFIG = {
  home: '/nowhere',
  ask: () => Promise.resolve({ outcome: 'cancelled' } as const),
  appearance: { read: () => ({}), write: () => undefined },
  onApplied: () => undefined,
} as unknown as AppThemeConfig;

function toolsOf(extensions: Record<string, unknown>): readonly string[] {
  const contributed = appThemeToolExtension()({ config: { extensions } } as ToolExtensionContext);
  return contributed.map((tool) => tool.name);
}

describe('组合根给了配置键', () => {
  it('四件工具一起装上，一件不少', () => {
    expect(toolsOf({ [APP_THEME_CONFIG_KEY]: CONFIG })).toEqual([...APP_THEME_TOOL_NAMES]);
  });
});

describe('组合根没给配置键：整块不装，而不是崩', () => {
  it('一件工具都不装', () => {
    expect(toolsOf({})).toEqual([]);
  });

  it('取配置回 undefined，而不是一个看起来像配置的空对象', () => {
    expect(appThemeConfigOf({})).toBeUndefined();
    expect(appThemeConfigOf({ extensions: {} })).toBeUndefined();
  });
});

describe('键名抄错了', () => {
  it('工具面落空，而不是拿一份看起来像配置的东西凑合装上', () => {
    const typo = { 'topos.app-theme': CONFIG };

    expect(toolsOf(typo)).toEqual([]);
    expect(appThemeConfigOf({ extensions: typo })).toBeUndefined();
  });
});
