/**
 * 颜色这一层的判定、规范化与合成。
 *
 * 它此前是**两份**：`check.ts` 里一条 `HEX`、`store.ts` 里另一条。放开透明度会把这个
 * 欠账变成 bug——漏改一处的现象不是报错，是「界面存得进、模型存不进」（或者反过来），
 * 而两条路都不会红。所以这一节连着把两份收成一份，用例钉在收完的那一份上。
 */
import { describe, expect, it } from 'vitest';

import {
  ALPHA_CHANNELS,
  colorProblem,
  compositeOver,
  contrastRatio,
  normalizeColor,
  rgbaOf,
} from '@/color.js';

describe('一个颜色收不收', () => {
  it('六位十六进制照旧过，大小写都收', () => {
    expect(colorProblem('colors.accent', '#4EA8DE', false)).toBeUndefined();
    expect(colorProblem('colors.accent', '#4ea8de', false)).toBeUndefined();
  });

  it('形状不认识时点名是哪个字段——一句笼统的「非法」会让模型把每个色值挨个换一遍', () => {
    expect(colorProblem('colors.accent', '#FFF', false)).toContain('colors.accent');
    expect(colorProblem('colors.accent', 'red', false)).toContain('colors.accent');
    expect(colorProblem('colors.accent', '#12345', false)).toContain('colors.accent');
    expect(colorProblem('colors.accent', 42, false)).toContain('colors.accent');
  });

  /**
   * **透明度只对面板色开。** 别的通道底下没有东西可透：文字带 alpha 会让对比度这道
   * 门槛算的不是屏幕上那个颜色，主色带 alpha 会让按钮的底露出它压着的任意东西。
   */
  it('收得下透明度的通道只有面板色那一个', () => {
    expect([...ALPHA_CHANNELS]).toEqual(['surface']);
  });

  it('不开透明度的通道上给了 alpha，点名并说清为什么', () => {
    expect(colorProblem('colors.text', '#F2F5FA80', false)).toContain('colors.text');
    expect(colorProblem('colors.text', 'rgba(242, 245, 250, 0.5)', false)).toContain('colors.text');
  });

  it('开了透明度的通道收八位十六进制与 rgba()', () => {
    expect(colorProblem('colors.surface', '#F5F0EAD1', true)).toBeUndefined();
    expect(colorProblem('colors.surface', 'rgba(245, 240, 234, 0.82)', true)).toBeUndefined();
    expect(colorProblem('colors.surface', 'rgb(245, 240, 234)', true)).toBeUndefined();
  });

  it('rgba() 的通道越界或 alpha 越界仍然被点名', () => {
    expect(colorProblem('colors.surface', 'rgba(300, 0, 0, 0.5)', true)).toContain(
      'colors.surface',
    );
    expect(colorProblem('colors.surface', 'rgba(0, 0, 0, 1.5)', true)).toContain('colors.surface');
  });
});

describe('规范化', () => {
  /**
   * **不透明的色值在盘上一个字节都不变。** 这条是本节全部回归的地基：只要 alpha 是 1，
   * 存进去的还是今天那个 `#RRGGBB`，「这套主题变了没有」这个判断不会在新语法上翻车。
   */
  it('alpha 等于 1 的任何写法都落回六位十六进制', () => {
    expect(normalizeColor('#4ea8de')).toBe('#4EA8DE');
    expect(normalizeColor('#4EA8DEFF')).toBe('#4EA8DE');
    expect(normalizeColor('rgb(78, 168, 222)')).toBe('#4EA8DE');
    expect(normalizeColor('rgba(78, 168, 222, 1)')).toBe('#4EA8DE');
  });

  it('半透明落成八位十六进制，末两位是透明度', () => {
    expect(normalizeColor('rgba(245, 240, 234, 0.82)')).toBe('#F5F0EAD1');
    expect(normalizeColor('#f5f0ead1')).toBe('#F5F0EAD1');
  });

  it('透明度量化到 1/255：这是把两种写法收成一种的代价，落在小数点后三位', () => {
    expect(rgbaOf(normalizeColor('rgba(245, 240, 234, 0.45)'))[3]).toBeCloseTo(0.45, 2);
  });
});

describe('合成到兜底色上', () => {
  /**
   * **不透明时合成是恒等的。** 对比度判据换成「先合成再比」之后，今天那些主题的
   * 结果必须逐字节不变——而这一条就是它成立的全部原因，不是一个近似。
   */
  it('alpha 等于 1 时，合成结果逐字节等于前景色本身', () => {
    expect(compositeOver('#171A2E', '#000000')).toBe('#171A2E');
    expect(compositeOver('#FFFFFF', '#131313')).toBe('#FFFFFF');
    expect(compositeOver('#F5F0EAFF', '#131313')).toBe('#F5F0EA');
  });

  it('全透明时，合成结果就是兜底色', () => {
    expect(compositeOver('#F5F0EA00', '#131313')).toBe('#131313');
  });

  it('半透明落在两者之间', () => {
    // 0x80 = 128 → α = 128/255 = 0.50196；#FFFFFF 与 #000000 之间正好过半一点点。
    expect(compositeOver('#FFFFFF80', '#000000')).toBe('#808080');
  });
});

describe('对比度', () => {
  it('与前后顺序无关', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
  });
});
