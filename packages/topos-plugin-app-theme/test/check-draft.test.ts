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

  it('不透明时这份主题是过的——被拒的是透明度那一步，不是这套配色', () => {
    expect(contrastRatio(FROSTED.colors.text, FROSTED.colors.surface)).toBeGreaterThanOrEqual(
      MIN_TEXT_CONTRAST,
    );
    expect(checkThemeDraft(FROSTED).ok).toBe(true);
  });

  it('磨砂一档（α≈0.82）合成之后仍在门槛之上，照收', () => {
    expect(checkThemeDraft(frosted('#F5F0EAD1')).ok).toBe(true);
  });

  /**
   * **这条用例是本节存在的全部理由。** 放开 alpha 而判据仍算 `text` vs `surface`，
   * 这一份会被照收——而它一旦生效，一屏字读不出来，用户连改回来的入口都点不到。
   */
  it('透过头之后合成底色跌破门槛，拒绝，并点名是这两项之间的事', () => {
    const checked = checkThemeDraft(frosted('rgba(245, 240, 234, 0.45)'));

    expect(checked.ok).toBe(false);
    expect(!checked.ok && checked.problem).toContain('colors.text');
    expect(!checked.ok && checked.problem).toContain('colors.surface');
  });

  it('拒绝理由说清算的是合成之后那层底，不是壁纸——否则作者会去换壁纸', () => {
    const checked = checkThemeDraft(frosted('rgba(245, 240, 234, 0.45)'));

    expect(!checked.ok && checked.problem).toContain('壁纸');
  });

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
describe('不透明主题的回归', () => {
  const OPAQUE = [
    { surface: '#101828', text: '#F2F5FA' },
    { surface: '#FFFFFF', text: '#767676' },
    { surface: '#FFFFFF', text: '#777777' },
    { surface: '#FFFFFF', text: '#F8F8F8' },
    { surface: '#F5F0EA', text: '#7A6257' },
    { surface: '#F5F0EA', text: '#857066' },
    { surface: '#201B1B', text: '#F2EEEE' },
    { surface: '#FFF7ED', text: '#4A3432' },
  ] as const;

  /**
   * **门槛翻面的那一个字节也不许动。** 下面那张表只钉了过与不过，而「合成这一步是
   * 恒等的」这件事要在**边界**上才验得出来：把文字从纯黑扫到纯白，判定翻面的那一档
   * 必须与老算法落在同一个字节上。合成哪怕偏一点点，这一档就会挪位。
   */
  it('灰阶扫一遍白底：门槛翻面的位置与老算法逐字节相同', () => {
    for (const appearance of ['light', 'dark'] as const) {
      const flipped: number[] = [];
      const expected: number[] = [];
      for (let byte = 0; byte <= 255; byte += 1) {
        const text = `#${byte.toString(16).padStart(2, '0').repeat(3).toUpperCase()}`;
        const checked = checkThemeDraft({
          ...GOOD,
          appearance,
          colors: { ...GOOD.colors, surface: '#FFFFFF', text },
        });
        if (checked.ok) {
          flipped.push(byte);
        }
        if (contrastRatio(text, '#FFFFFF') >= MIN_TEXT_CONTRAST) {
          expected.push(byte);
        }
      }

      expect([appearance, flipped]).toEqual([appearance, expected]);
    }
  });

  it('两档明暗下，判定与「text 对 surface」的老算法逐条相同', () => {
    for (const appearance of ['light', 'dark'] as const) {
      for (const pair of OPAQUE) {
        const checked = checkThemeDraft({
          ...GOOD,
          appearance,
          colors: { ...GOOD.colors, ...pair },
        });

        expect([appearance, pair.surface, pair.text, checked.ok]).toEqual([
          appearance,
          pair.surface,
          pair.text,
          contrastRatio(pair.text, pair.surface) >= MIN_TEXT_CONTRAST,
        ]);
      }
    }
  });
});

/**
 * **壁纸构图跟着草稿走同一条路。**
 *
 * `hero` 本身是三态（没给 / 一条引用 / 不能收），构图是它的邻居而不是它的子字段——
 * `hero` 在清单上是一个字符串（线上是路径、盘上是文件名、界面里是 data URL），
 * 挂不下一个对象。所以焦点与安全区落在 `heroComposition` 这一项上。
 */
describe('壁纸构图', () => {
  it('给了构图就原样留在清单上——模型说的焦点要一路通到界面', () => {
    const checked = checkThemeDraft({
      ...GOOD,
      heroComposition: { focusX: 0.14, focusY: 0.46, safeArea: 'left' },
    });

    expect(checked.ok).toBe(true);
    expect(checked.ok && checked.theme.heroComposition).toEqual({
      focusX: 0.14,
      focusY: 0.46,
      safeArea: 'left',
    });
  });

  it('坏构图当场点名是哪一项，而不是把整份主题拒成一句「非法」', () => {
    const checked = checkThemeDraft({ ...GOOD, heroComposition: { focusX: 1.4 } });

    expect(checked.ok).toBe(false);
    expect(!checked.ok && checked.problem).toContain('focusX');
  });

  it('不给构图时清单上压根没有这个键——缺省就是今天那条写死的正中', () => {
    const checked = checkThemeDraft(GOOD);

    expect(checked.ok && 'heroComposition' in checked.theme).toBe(false);
  });
});
