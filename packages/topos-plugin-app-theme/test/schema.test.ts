/**
 * 主题清单的 schema：**加的四条各自守什么，以及加法为什么不抬版本**。
 *
 * 这一层是「写盘前的最后一道守卫」与「说给模型听的逐项点名」共用的那份判定
 * （`store.ts` 与 `check.ts` 各调一次）。两处各写一遍的后果本仓已经吃过：同一片目录
 * 两条路两个答案，而没有任何一处会红。
 */
import { describe, expect, it } from 'vitest';

import {
  MAX_FONT_STACK,
  OPTIONAL_CHANNELS,
  RADIUS_KEYS,
  REQUIRED_CHANNELS,
  SAFE_AREAS,
  TONE_KEYS,
  TYPE_SCALE_MAX,
  TYPE_SCALE_MIN,
  fontStackProblem,
  heroCompositionProblem,
  paletteExtrasProblem,
  pickPaletteExtras,
  pickThemeExtras,
  radiusProblem,
  themeExtrasProblem,
  toneProblem,
  typeScaleProblem,
} from '@/schema.js';

const PALETTE = {
  accent: '#24C9D7',
  secondary: '#7A86D8',
  surface: '#171A2E',
  text: '#F0E6C8',
};

describe('字体栈', () => {
  it('普通字体栈过', () => {
    expect(fontStackProblem('fonts.mono', 'ui-monospace, Menlo, monospace')).toBeUndefined();
  });

  it('带分号的值被拒——它要写进 CSS 自定义属性，一个分号就能拼出第二条声明', () => {
    const problem = fontStackProblem('fonts.mono', 'Menlo; background: red');

    expect(problem).toContain('fonts.mono');
  });

  it('带花括号或 url() 的值被拒', () => {
    expect(fontStackProblem('fonts.sans', 'a{b}')).toContain('fonts.sans');
    expect(fontStackProblem('fonts.sans', 'url(http://ip:port/x)')).toContain('fonts.sans');
  });

  it(`超过 ${String(MAX_FONT_STACK)} 个字符的不是字体栈`, () => {
    const long = new Array(MAX_FONT_STACK + 1).fill('a').join('');

    expect(fontStackProblem('fonts.sans', long)).toContain(String(MAX_FONT_STACK));
    expect(fontStackProblem('fonts.sans', long.slice(1))).toBeUndefined();
  });

  it('空字符串被拒：写进去等于把字体设成空，界面退回浏览器默认而不是主题默认', () => {
    expect(fontStackProblem('fonts.sans', '   ')).toContain('fonts.sans');
  });
});

describe('字号倍率', () => {
  it('落在闸内的倍率过', () => {
    expect(typeScaleProblem(TYPE_SCALE_MIN)).toBeUndefined();
    expect(typeScaleProblem(TYPE_SCALE_MAX)).toBeUndefined();
    expect(typeScaleProblem(1)).toBeUndefined();
  });

  it('闸外的倍率被拒——它乘在用户自己调过的字号上，越界即一屏字看不清', () => {
    expect(typeScaleProblem(TYPE_SCALE_MIN - 0.01)).toContain(String(TYPE_SCALE_MIN));
    expect(typeScaleProblem(TYPE_SCALE_MAX + 0.01)).toContain(String(TYPE_SCALE_MAX));
  });

  it('非有限数被拒', () => {
    expect(typeScaleProblem(Number.NaN)).not.toBeUndefined();
    expect(typeScaleProblem(Number.POSITIVE_INFINITY)).not.toBeUndefined();
  });
});

describe('圆角', () => {
  it('六个档位里主题碰得到的那五个都认', () => {
    expect([...RADIUS_KEYS]).toEqual(['chip', 'control', 'card', 'panel', 'modal']);
  });

  it('整数像素过，负数与超大被拒', () => {
    expect(radiusProblem({ card: 12 })).toBeUndefined();
    expect(radiusProblem({ card: -1 })).toContain('radius.card');
    expect(radiusProblem({ card: 999 })).toContain('radius.card');
  });

  it('小数被拒：半个像素的圆角在两倍屏上是一条毛边', () => {
    expect(radiusProblem({ chip: 6.5 })).toContain('radius.chip');
  });

  it('不认识的档位被拒，而不是安静忽略——安静忽略的现象是「我明明设了它没生效」', () => {
    expect(radiusProblem({ pill: 4 })).toContain('pill');
  });
});

describe('语义色调', () => {
  it('九档 tone 加上 danger，一个不多一个不少', () => {
    expect([...TONE_KEYS]).toEqual([
      'slate',
      'blue',
      'violet',
      'teal',
      'amber',
      'green',
      'rose',
      'cyan',
      'indigo',
      'danger',
    ]);
  });

  it('六位十六进制过，别的形状被拒', () => {
    expect(toneProblem({ danger: '#FF0000' })).toBeUndefined();
    expect(toneProblem({ danger: 'red' })).toContain('tones.danger');
    expect(toneProblem({ blue: '#FFF' })).toContain('tones.blue');
  });

  it('不认识的色调名被拒', () => {
    expect(toneProblem({ magenta: '#FF00FF' })).toContain('magenta');
  });

  /**
   * **落盘一律是六位十六进制**，与可选通道那半边（`pickPaletteExtras`）逐字同一条：
   * 同一个色值两种写法在盘上要是同一份，否则「这套主题变了没有」这个判断会在大小写
   * 或语法上翻车。
   *
   * 色调这一格还多守一条**跨层的**：界面那一侧的 `hexToChannel` 只认六位，认不出直接
   * 抛，而 `applyThemeTokens` 那条调用链上没有 try/catch——一个原样落盘的
   * `rgb(255, 0, 0)` 不是一格颜色不对，是整棵渲染树当场炸掉。
   */
  it('写法归一：rgb() 与满格透明度的八位都落成六位', () => {
    expect(pickThemeExtras({ tones: { danger: 'rgb(255, 0, 0)' } })).toEqual({
      tones: { danger: '#FF0000' },
    });
    expect(pickThemeExtras({ tones: { blue: '#0000ffff' } })).toEqual({
      tones: { blue: '#0000FF' },
    });
    // 大小写也归一——`#ff0000` 与 `#FF0000` 在盘上是同一份。
    expect(pickThemeExtras({ tones: { rose: '#ff3355' } })).toEqual({
      tones: { rose: '#FF3355' },
    });
  });

  /** **色调不开透明度**：alpha 只对面板色开，别的通道底下没有东西可透。 */
  it('带透明度的色调仍然被拒——两种写法都是', () => {
    expect(toneProblem({ danger: '#FF000080' })).toContain('tones.danger');
    expect(toneProblem({ blue: 'rgba(0, 0, 255, 0.5)' })).toContain('tones.blue');
  });
});

describe('色板上的可选通道', () => {
  it('必填四个、可选那些，各自是一张闭集', () => {
    expect([...REQUIRED_CHANNELS]).toEqual(['accent', 'secondary', 'surface', 'text']);
    expect([...OPTIONAL_CHANNELS]).toEqual(['accentAlt']);
  });

  it('一个都不给的色板照过——四通道的旧清单一个字不改还是合法的', () => {
    expect(paletteExtrasProblem(PALETTE)).toBeUndefined();
    expect(pickPaletteExtras(PALETTE)).toEqual({});
  });

  it('六位十六进制过，别的形状被点名', () => {
    expect(paletteExtrasProblem({ ...PALETTE, accentAlt: '#FF4D4F' })).toBeUndefined();
    expect(paletteExtrasProblem({ ...PALETTE, accentAlt: '#FFF' })).toContain('colors.accentAlt');
    expect(paletteExtrasProblem({ ...PALETTE, accentAlt: 'red' })).toContain('colors.accentAlt');
  });

  it('不认识的通道被拒，而不是安静忽略——安静忽略的现象是「我明明填了它没生效」', () => {
    expect(paletteExtrasProblem({ ...PALETTE, accentalt: '#FF4D4F' })).toContain('accentalt');
    expect(paletteExtrasProblem({ ...PALETTE, panelAlt: '#FF4D4F' })).toContain('panelAlt');
  });

  it('挑出来的只有认得的那些，且大写归一——同一个色值两种拼法在盘上要是同一份', () => {
    expect(pickPaletteExtras({ ...PALETTE, accentAlt: '#ff4d4f' })).toEqual({
      accentAlt: '#FF4D4F',
    });
  });
});

/**
 * **壁纸构图**：焦点落在图的哪一点，以及要不要把它让开侧栏那一条。
 *
 * 这一组判的是「这张表上该有哪些键、值落不落在闸内」。**落到屏幕上是
 * `background-position`**（壁纸是根元素的 `background-image`，不是一个 `<img>`，
 * 所以不是 `object-position`），那一半由 `@topos/app` 自己的用例守。
 */
describe('壁纸构图', () => {
  it('两档安全区，一个不多一个不少', () => {
    expect([...SAFE_AREAS]).toEqual(['none', 'left']);
  });

  it('0 到 1 的焦点过，两端都算在内——0 与 1 是「贴着这条边」，不是越界', () => {
    expect(heroCompositionProblem({ focusX: 0, focusY: 1 })).toBeUndefined();
    expect(
      heroCompositionProblem({ focusX: 0.22, focusY: 0.17, safeArea: 'none' }),
    ).toBeUndefined();
  });

  it('越界的焦点被点名，而不是夹到边上——夹了之后作者看到的是「我填的数没生效」', () => {
    expect(heroCompositionProblem({ focusX: -0.01 })).toContain('focusX');
    expect(heroCompositionProblem({ focusY: 1.01 })).toContain('focusY');
  });

  it('非有限数与字符串被拒——它要乘进一条 calc，一个 NaN 会让焦点无声地落到 0%', () => {
    expect(heroCompositionProblem({ focusX: Number.NaN })).toContain('focusX');
    expect(heroCompositionProblem({ focusY: '0.5' })).toContain('focusY');
  });

  it('不认识的安全区档被拒，而不是当作 none', () => {
    expect(heroCompositionProblem({ safeArea: 'left' })).toBeUndefined();
    expect(heroCompositionProblem({ safeArea: 'right' })).toContain('safeArea');
  });

  it('不认识的键被拒——安静忽略的现象是「我明明填了它没生效」', () => {
    expect(heroCompositionProblem({ focusZ: 0.5 })).toContain('focusZ');
    expect(heroCompositionProblem({ safearea: 'left' })).toContain('safearea');
  });

  it('构图与四组新字段走同一条路：给了就挑出来，不给就不出现这个键', () => {
    expect(pickThemeExtras({ heroComposition: { focusX: 0.22, safeArea: 'left' } })).toEqual({
      heroComposition: { focusX: 0.22, safeArea: 'left' },
    });
    expect(pickThemeExtras({})).toEqual({});
  });

  it('挑的时候只留认得的那几个键', () => {
    expect(pickThemeExtras({ heroComposition: { focusY: 0.46, focusZ: 3 } })).toEqual({
      heroComposition: { focusY: 0.46 },
    });
  });

  it('坏构图由 themeExtrasProblem 一起拦下——store 与 check 共用的就是这一份', () => {
    expect(themeExtrasProblem({ heroComposition: { focusX: 2 } })).toContain('focusX');
    expect(themeExtrasProblem({ heroComposition: 'center' })).toContain('heroComposition');
  });
});
