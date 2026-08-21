/**
 * 模型写出来的主题**必须先过一遍校验**再落盘。
 *
 * 这层是纯函数，单独测：坏主题的后果不是「保存失败」，是**界面变成一片空白**——
 * 而那时用户连「改回去」的入口都点不到（设置面板也用同一套色板画）。所以拒绝
 * 必须发生在写盘之前，且要说清是哪一项不对，否则模型只会换个字段再试一次。
 */
import { describe, expect, it } from 'vitest';

import { checkThemeDraft, contrastRatio, MIN_TEXT_CONTRAST } from '@/check.js';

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

  it('小写色值照收——十六进制不区分大小写，拒掉它只是在为难模型', () => {
    const checked = checkThemeDraft({
      ...GOOD,
      colors: { ...GOOD.colors, accent: '#4ea8de' },
    });

    expect(checked.ok && checked.theme.colors.accent).toBe('#4EA8DE');
  });

  /**
   * **说清是哪一项**。一句笼统的「主题非法」会让模型把四个色值挨个换一遍再试，
   * 每一次都是一轮白跑的请求，而用户看到的是 agent 卡在原地反复保存。
   */
  it('色值不是六位十六进制时，拒绝里点名是哪个通道', () => {
    const checked = checkThemeDraft({
      ...GOOD,
      colors: { ...GOOD.colors, surface: 'rgb(1,2,3)' },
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

  /**
   * **白底白字进不去**。这条是本层存在的全部理由：结构合法、四个色值都是正经
   * 十六进制，界面照样没法用——而它一旦落盘并生效，用户就没有入口改回来了。
   */
  it('文字与底色对比度不足时拒绝，并点名是这两项之间的事', () => {
    const checked = checkThemeDraft({
      ...GOOD,
      colors: { ...GOOD.colors, surface: '#FFFFFF', text: '#F8F8F8' },
    });

    expect(checked.ok).toBe(false);
    expect(!checked.ok && checked.problem).toContain('colors.text');
    expect(!checked.ok && checked.problem).toContain('colors.surface');
  });

  it('刚好压在门槛上的一对颜色算过——门槛是下限不是禁区', () => {
    // #767676 / #FFFFFF 是 WCAG 文档里的经典临界对，比值 4.54。
    const ratio = contrastRatio('#767676', '#FFFFFF');

    expect(ratio).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(
      checkThemeDraft({ ...GOOD, colors: { ...GOOD.colors, surface: '#FFFFFF', text: '#767676' } })
        .ok,
    ).toBe(true);
  });

  it('对比度与前后顺序无关——谁深谁浅由算法自己分辨', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
  });
});
