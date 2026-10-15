/**
 * **插件标识 → 提示词标志的命名法**在宿主这一侧的影子守卫。
 *
 * 旧 `toposKernel` 轨「每个装上了的内核插件一个标志」那一半随旧轨删除（design §23.1）；
 * catalog 插件的标志由 `catalog-plugin-prompts.ts` 声明，其行为用例在那一侧。
 */
import { describe, expect, it } from 'vitest';

import { pluginPromptFlag } from '@topos/core';

/**
 * **命名法逐字钉死**（`topos-plugin-open-surface` design §5 的那张表）。
 *
 * 它守的不是"这个函数写得对不对"，而是**这份影子实现与 core 那份真身没有分叉**：
 * 标志要由插件作者亲手写进自己节的 `when:`，一旦两边对同一个 id 算出两个名字，
 * 作者按其中一种写，另一种就永远匹配不上——而只有一侧会报错。
 */
describe('插件标识 → 提示词标志的命名法', () => {
  it('按 design 那张表逐字映射', () => {
    expect(pluginPromptFlag('topos-plugin-weather')).toBe('plugin.topos_plugin_weather');
    expect(pluginPromptFlag('@acme/thing')).toBe('plugin.acme_thing');
  });

  it('连字符与下划线两种写法落到同一个名字——撞车检测存在的全部理由', () => {
    expect(pluginPromptFlag('acme-thing')).toBe(pluginPromptFlag('acme_thing'));
  });
});
