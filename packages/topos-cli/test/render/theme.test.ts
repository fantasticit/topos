/**
 * 符号与配色。
 *
 * 这里不断言"某个状态长什么样"——那是表现层，改一个符号就该红的测试没有价值。
 * 要守的是三条**结构性**约束：
 *
 *  1. 每个枚举值都有对应的呈现，没有漏项（漏了会在界面上变成 undefined）；
 *  2. 四种工具结局的符号**两两不同**——只靠颜色区分，在无色终端上等于没区分；
 *  3. ASCII 降级集合覆盖全部符号，且确实全是 ASCII（否则降级白降）。
 */
import { describe, expect, it } from 'vitest';

import {
  CATEGORY_SYMBOLS,
  LAYOUT,
  NOTE_BADGES,
  RUNNING_BADGE,
  RUN_BADGES,
  TOOL_BADGES,
  asciiMode,
  badgeSymbol,
  categorySymbol,
} from '@/render/theme.js';
import { NOTE_LEVELS, RUN_OUTCOMES, TOOL_CATEGORIES, TOOL_OUTCOMES } from '@/render/types.js';

const isAscii = (text: string): boolean => [...text].every((ch) => ch.charCodeAt(0) < 128);

describe('对话区排版常量（render-hierarchy）', () => {
  it('次要缩进严格大于主轴缩进，用户行与助手行都有上边距', () => {
    expect(LAYOUT.metaGutter).toBeGreaterThan(LAYOUT.gutter);
    expect(LAYOUT.gutter).toBeGreaterThanOrEqual(1);
    expect(LAYOUT.userRowMarginTop).toBeGreaterThanOrEqual(1);
    expect(LAYOUT.answerMarginTop).toBeGreaterThanOrEqual(1);
  });
});

describe('枚举没有漏项', () => {
  it('每种工具结局、通知级别、运行结局、工具类别都有对应呈现', () => {
    expect([
      TOOL_OUTCOMES.filter((key) => TOOL_BADGES[key] === undefined),
      NOTE_LEVELS.filter((key) => NOTE_BADGES[key] === undefined),
      RUN_OUTCOMES.filter((key) => RUN_BADGES[key] === undefined),
      TOOL_CATEGORIES.filter((key) => CATEGORY_SYMBOLS[key] === undefined),
    ]).toEqual([[], [], [], []]);
  });
});

describe('状态之间可区分', () => {
  it('四种工具结局的符号两两不同——只靠颜色区分在无色终端上等于没区分', () => {
    const symbols = TOOL_OUTCOMES.map((key) => TOOL_BADGES[key].symbol);
    expect(new Set(symbols).size).toBe(symbols.length);
  });

  it('在飞与已结算用不同的符号', () => {
    expect(TOOL_OUTCOMES.map((key) => TOOL_BADGES[key].symbol)).not.toContain(RUNNING_BADGE.symbol);
  });

  it('伪成功与正常结束的符号不同：max-turns / truncated 不许看起来像成功', () => {
    expect([RUN_BADGES['max-turns'].symbol, RUN_BADGES.truncated.symbol]).not.toContain(
      RUN_BADGES.ok.symbol,
    );
  });
});

describe('ASCII 降级', () => {
  it('全部符号都有 ASCII 替身，且替身确实全是 ASCII', () => {
    const nonAscii = [
      ...Object.values(TOOL_BADGES),
      ...Object.values(NOTE_BADGES),
      ...Object.values(RUN_BADGES),
      RUNNING_BADGE,
    ]
      .map((badge) => badge.ascii)
      .filter((text) => !isAscii(text));

    expect(nonAscii).toEqual([]);
  });

  it('工具类别的 ASCII 替身同样全是 ASCII', () => {
    const nonAscii = Object.values(CATEGORY_SYMBOLS)
      .map((entry) => entry.ascii)
      .filter((text) => !isAscii(text));

    expect(nonAscii).toEqual([]);
  });

  it('开关决定取哪一套符号', () => {
    expect([badgeSymbol(RUNNING_BADGE, false), badgeSymbol(RUNNING_BADGE, true)]).toEqual([
      RUNNING_BADGE.symbol,
      RUNNING_BADGE.ascii,
    ]);
    expect([categorySymbol('exec', false), categorySymbol('exec', true)]).toEqual([
      CATEGORY_SYMBOLS.exec.glyph,
      CATEGORY_SYMBOLS.exec.ascii,
    ]);
  });

  it('降级由显式开关决定，不做平台嗅探——同一个 Windows 上两种终端表现天差地别', () => {
    expect([
      asciiMode({}),
      asciiMode({ TOPOS_ASCII: '' }),
      asciiMode({ TOPOS_ASCII: '0' }),
      asciiMode({ TOPOS_ASCII: '1' }),
      asciiMode({ TOPOS_ASCII: 'yes' }),
    ]).toEqual([false, false, false, true, true]);
  });
});
