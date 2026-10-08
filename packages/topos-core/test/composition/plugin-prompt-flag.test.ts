/**
 * 插件提示词标志的命名法（从旧内核轨注册面的用例原样迁来，design §23.1）。
 *
 * 两个组合根与各插件包都从 `@topos/core` 引这一份；它若算错，`when:` 引用的标志与
 * 组合根并进 `promptContext.flags` 的标志对不上，那一节就静默不装。
 */
import { describe, expect, it } from 'vitest';

import { pluginPromptFlag } from '@/composition/plugin-prompt-flag';

const PLUGIN = '@acme/thing';

describe('合成标志：`plugin:<id>` 用不了，因为标志的字符集不认冒号也不认连字符', () => {
  it.each([
    ['topos-plugin-weather', 'plugin.topos_plugin_weather'],
    ['@acme/thing', 'plugin.acme_thing'],
    ['plain', 'plugin.plain'],
  ])('%s → %s', (id, flag) => {
    expect(pluginPromptFlag(id)).toBe(flag);
  });

  /**
   * `prompt/section.ts` 的 `FLAG_CONDITION` 是 `/^(!?)([A-Za-z_][A-Za-z0-9_.]*)$/`。
   * 合成出来的标志若过不了它，那一节会在装配期抛 `UNKNOWN_FLAG`/`INVALID_CONDITION`。
   */
  it.each([['topos-plugin-weather'], ['@acme/thing'], ['a.b-c_d/e@f']])(
    '合成出来的标志过得了提示词标志的字符集（%s）',
    (id) => {
      expect(pluginPromptFlag(id)).toMatch(/^[A-Za-z_][A-Za-z0-9_.]*$/);
    },
  );

  it('可预测：同一个 id 永远得到同一个标志——作者要亲手把它写进自己的 when', () => {
    expect(pluginPromptFlag(PLUGIN)).toBe(pluginPromptFlag(PLUGIN));
  });

  it('连字符与下划线归一到同一个标志：撞车由装配层处置，不在这里分叉', () => {
    expect(pluginPromptFlag('acme-thing')).toBe(pluginPromptFlag('acme_thing'));
  });

  it('一个字母数字都不剩的 id 当场拒绝，而不是返回所有此类插件共用的 `plugin.`', () => {
    expect(() => pluginPromptFlag('@/-')).toThrow();
  });
});
