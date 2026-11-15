/**
 * 模型写出来的主题**必须先过一遍校验**再落盘。
 *
 * 这层是纯函数，单独测：坏主题的后果不是「保存失败」，是**界面变成一片空白**——
 * 而那时用户连「改回去」的入口都点不到（设置面板也用同一套色板画）。所以拒绝
 * 必须发生在写盘之前，且要说清是哪一项不对，否则模型只会换个字段再试一次。
 */
import { describe, expect, it } from 'vitest';

import { checkThemeDraft } from '@/check.js';

const GOOD = {
  id: 'ocean-night',
  name: '深海',
  appearance: 'dark',
  colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
};

describe('主题草稿的校验', () => {
  it('一份齐备的草稿通过，并把色值规范成大写十六进制', () => {
    const checked = checkThemeDraft(GOOD);

    expect(checked.ok).toBe(true);
    expect(checked.ok && checked.theme.colors.accent).toBe('#4EA8DE');
    expect(checked.ok && checked.theme.id).toBe('ocean-night');
    expect(checked.ok && checked.theme.origin).toBe('user');
  });

  /**
   * **说清是哪一项**。一句笼统的「主题非法」会让模型把四个色值挨个换一遍再试，
   * 每一次都是一轮白跑的请求，而用户看到的是 agent 卡在原地反复保存。
   *
   * **反例从 `rgb(1,2,3)` 换成了一条真的不认识的串**：面板色放开透明度那一节顺手
   * 把 `rgb()` / `rgba()` 也收了（10/50 份外部主题用的就是这个写法），于是原来那个
   * 反例变成了一个合法的近黑色——用例还会绿，但它已经不测任何东西了。
   */
  it('色值形状不认识时，拒绝里点名是哪个通道', () => {
    const checked = checkThemeDraft({
      ...GOOD,
      colors: { ...GOOD.colors, surface: '#12345' },
    });

    expect(checked.ok).toBe(false);
    expect(!checked.ok && checked.problem).toContain('surface');
  });

  it('标识不是 kebab-case 时点名 id——它要当目录名用', () => {
    const checked = checkThemeDraft({ ...GOOD, id: 'Ocean Night' });

    expect(checked.ok).toBe(false);
    expect(!checked.ok && checked.problem).toContain('id');
  });

  it('明暗只有两种，第三种要点名 appearance', () => {
    const checked = checkThemeDraft({ ...GOOD, appearance: 'auto' });

    expect(checked.ok).toBe(false);
    expect(!checked.ok && checked.problem).toContain('appearance');
  });

  it('名字全是空白时点名 name——那会在选择器里显示成一条无名的行', () => {
    const checked = checkThemeDraft({ ...GOOD, name: '   ' });

    expect(checked.ok).toBe(false);
    expect(!checked.ok && checked.problem).toContain('name');
  });

  it('少一个色值通道时点名缺的那个，而不是整份重来', () => {
    const checked = checkThemeDraft({
      ...GOOD,
      colors: {
        accent: GOOD.colors.accent,
        secondary: GOOD.colors.secondary,
        surface: GOOD.colors.surface,
      },
    });

    expect(checked.ok).toBe(false);
    expect(!checked.ok && checked.problem).toContain('text');
  });
});

/**
 * **面板收透明度，门槛跟着换算法。**
 *
 * 10/50 份外部主题把面板定成半透明，而用半透明面板的恰恰是有壁纸的那些——他们要的
 * 是壁纸从面板底下透出来。只收不透明面板色，等于「支持壁纸的方式是让面板把壁纸盖死」。
 *
 * 放开 alpha 就必须同时换判据：面板半透明时正文底下的真实颜色不再是 `colors.surface`。
 * 壁纸不参与计算（它是一张任意的图，算不出一个数），判据按**一个近似**算——把面板
 * 合成到本仓自己派生的那层兜底色（`background`）上，拿合成结果去比。
 * **那不是最坏情况**：壁纸比兜底暗时它偏松，见下面那份 fixture 的注释。
 *
 * **反例必须自己构造。** 初稿逐份扫过向量集里那 10 份半透明主题：把 alpha 一路推到 0
 * 也没有一份会被新判据拒（最低仍有 16.78:1），因为它们的面板与兜底是同一个明暗极性。
 * 要的是另一个形状——**浅色磨砂面板压在更暗的兜底上、正文本来就压着门槛**，也就是
 * 作者失手的那一类。
 */
describe('半透明面板与对比度判据', () => {
  /**
   * 构造的那一份：面板取初稿用的 `codex-1` 的 `#F5F0EA`，正文取一个**合法但压着门槛**
   * 的暖灰（不透明时 4.99:1，过）。明暗声明成 `dark`，于是兜底是面板暗 22% 的那一档
   * ——这是本仓的派生公式能造出的最深的兜底。
   *
   * **但它不是「最坏情况」，这份 fixture 自己就是反例**：按兜底算是 4.56:1（判过），
   * 而同一套色板配一张近黑壁纸时真实对比度只有 3.29:1。判据偏松的那一半就在这里。
   */
  const FROSTED = {
    id: 'frosted-cream',
    name: '磨砂奶油',
    appearance: 'dark',
    colors: { accent: '#B65F3B', secondary: '#6F6674', surface: '#F5F0EA', text: '#7A6257' },
  };

  function frosted(surface: string): unknown {
    return { ...FROSTED, colors: { ...FROSTED.colors, surface } };
  }

  it('面板色两种写法都收，落盘一律规范成八位十六进制', () => {
    const viaRgba = checkThemeDraft(frosted('rgba(245, 240, 234, 0.82)'));
    const viaHex = checkThemeDraft(frosted('#f5f0ead1'));

    expect(viaRgba.ok && viaRgba.theme.colors.surface).toBe('#F5F0EAD1');
    expect(viaHex.ok && viaHex.theme.colors.surface).toBe('#F5F0EAD1');
  });

  /**
   * **透明度只对面板开。** 正文带 alpha 会让这道门槛算的不是屏幕上那个颜色——
   * 门槛还在，但它守的东西没了，而这正是「静默失效」本身。
   */
  it('别的通道带透明度一律拒，并点名是哪个通道', () => {
    const checked = checkThemeDraft({
      ...FROSTED,
      colors: { ...FROSTED.colors, text: 'rgba(122, 98, 87, 0.5)' },
    });

    expect(checked.ok).toBe(false);
    expect(!checked.ok && checked.problem).toContain('colors.text');
  });
});

/**
 * **不透明主题的判定逐位不变。**
 *
 * 新判据先把面板合成到兜底色上再比，而 alpha 等于 1 时那一步是恒等的。所以今天盘上
 * 每一份主题的过与不过都必须与改动之前一模一样——这条不是「大体一致」，是逐条相等。
 */
