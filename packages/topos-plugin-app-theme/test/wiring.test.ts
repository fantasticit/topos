/**
 * **引这个包不等于装上了。**
 *
 * 与 `@topos/plugin-vision` 同一条纪律：本包一处进程级注册都没有（没有 `register.ts`，
 * 不投影会话事件、不挂运行拦截器），因此组合根必须显式做三件事，**缺一件的后果都
 * 不报错**：给配置键、挂工具贡献、加提示词目录并声明标志。
 *
 * 这一份守前两件的**联动**：工具面与提示词面读的必须是同一份配置。两处各判一次
 * 「这一块开没开」的话，迟早分岔成「提示词教它用 `theme_apply`，工具表里却没有」。
 */
import { describe, expect, it } from 'vitest';

import type { ToolExtensionContext } from '@topos/core';

import { APP_THEME_TOOL_NAMES, type AppThemeConfig } from '@/config.js';
import {
  APP_THEME_CONFIG_KEY,
  APP_THEME_PROMPT_FLAG,
  appThemeConfigOf,
  appThemePromptFlags,
  appThemeToolExtension,
} from '@/runtime.js';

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

  it('提示词标志跟着为真——工具在手就必须被告知过', () => {
    expect(appThemePromptFlags({ extensions: { [APP_THEME_CONFIG_KEY]: CONFIG } })).toEqual({
      [APP_THEME_PROMPT_FLAG]: true,
    });
  });
});

describe('组合根没给配置键：整块不装，而不是崩', () => {
  it('一件工具都不装', () => {
    expect(toolsOf({})).toEqual([]);
  });

  it('提示词标志为假，那一节一个字都不进提示词', () => {
    expect(appThemePromptFlags({})).toEqual({ [APP_THEME_PROMPT_FLAG]: false });
  });

  it('取配置回 undefined，而不是一个看起来像配置的空对象', () => {
    expect(appThemeConfigOf({})).toBeUndefined();
    expect(appThemeConfigOf({ extensions: {} })).toBeUndefined();
  });
});

describe('两面读的是同一份配置', () => {
  it('抄错了键名的装配，工具面与提示词面**一起**落空——不会一边有一边没有', () => {
    const typo = { 'topos.app-theme': CONFIG };

    expect(toolsOf(typo)).toEqual([]);
    expect(appThemePromptFlags({ extensions: typo })).toEqual({ [APP_THEME_PROMPT_FLAG]: false });
  });
});
