/**
 * 模型写出来的主题**先过这一关，再谈落盘**。
 *
 * 这一层与 `store.ts` 那道守卫的差别只有一条，而那一条是要害：**拒绝要说清是哪一项**。
 * 抛一句 `invalid hex` 服务的是界面（它已经过了一遍表单），而模型收到那句话只会把
 * 四个色值挨个换一遍再试，每一次都是一轮白跑的请求。
 */
import { describe, expect, it } from 'vitest';

import { MIN_TEXT_CONTRAST, checkThemeDraft, contrastRatio } from '@/check.js';

const DRAFT = {
  id: 'ocean-night',
  name: '深海',
  appearance: 'dark',
  colors: { accent: '#24C9D7', secondary: '#7A86D8', surface: '#171A2E', text: '#F0E6C8' },
};

function problemOf(input: unknown): string {
  const checked = checkThemeDraft(input);
  if (checked.ok) {
    throw new Error('本用例期望这份草稿被拒');
  }
  return checked.problem;
}

describe('对比度闸', () => {
  it('文字压在底色上看不清的主题过不去——它一旦生效，用户连改回来的入口都点不到', () => {
    const problem = problemOf({
      ...DRAFT,
      appearance: 'light',
      colors: { ...DRAFT.colors, surface: '#FFFFFF', text: '#F8F8F8' },
    });

    expect(problem).toContain(String(MIN_TEXT_CONTRAST));
  });

  it('对比度与两个颜色的先后无关：调用方不必先分辨谁深谁浅', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(contrastRatio('#FFFFFF', '#000000'));
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
  });
});

describe('四组新字段逐项点名', () => {
  it('字体栈不合规时，说得出是 fonts.mono 而不是笼统一句「非法」', () => {
    expect(problemOf({ ...DRAFT, fonts: { mono: 'Menlo; color: red' } })).toContain('fonts.mono');
  });

  it('字号倍率越界时，把闸的两头一起报出来——不然模型只能二分猜', () => {
    const problem = problemOf({ ...DRAFT, typeScale: 4 });

    expect(problem).toContain('0.8');
    expect(problem).toContain('1.4');
  });

  it('不认识的圆角档位被点名，而不是安静忽略', () => {
    expect(problemOf({ ...DRAFT, radius: { pill: 4 } })).toContain('pill');
  });

  it('合规的四组一起给，原样落进待写的那份清单', () => {
    const checked = checkThemeDraft({
      ...DRAFT,
      fonts: { mono: 'IBM Plex Mono, monospace' },
      typeScale: 1.1,
      radius: { card: 4 },
      tones: { danger: '#FF3355' },
    });

    expect(checked.ok && checked.theme.fonts).toEqual({ mono: 'IBM Plex Mono, monospace' });
    expect(checked.ok && checked.theme.typeScale).toBe(1.1);
    expect(checked.ok && checked.theme.radius).toEqual({ card: 4 });
    expect(checked.ok && checked.theme.tones).toEqual({ danger: '#FF3355' });
  });
});

describe('色板上的可选通道', () => {
  it('不认识的通道说得出是哪一个，而不是笼统一句「色板非法」', () => {
    expect(problemOf({ ...DRAFT, colors: { ...DRAFT.colors, panelAlt: '#223344' } })).toContain(
      'panelAlt',
    );
  });

  it('第二强调色不合规时点名 colors.accentAlt，而不是让模型把四个色值挨个换一遍', () => {
    expect(problemOf({ ...DRAFT, colors: { ...DRAFT.colors, accentAlt: '#FFF' } })).toContain(
      'colors.accentAlt',
    );
  });

  it('给了就原样落进待写的那份清单；不给就不出现这个键', () => {
    const dressed = checkThemeDraft({
      ...DRAFT,
      colors: { ...DRAFT.colors, accentAlt: '#ff4d4f' },
    });

    expect(dressed.ok && dressed.theme.colors.accentAlt).toBe('#FF4D4F');
    const bare = checkThemeDraft(DRAFT);
    expect(bare.ok && 'accentAlt' in bare.theme.colors).toBe(false);
  });
});

describe('壁纸：模型给的是一条引用，不是几 MB 的 base64', () => {
  it('给了引用就把它单独交出来，而清单里的 hero 仍是空的——图还没取到手', () => {
    const checked = checkThemeDraft({ ...DRAFT, hero: 'out/ocean.png' });

    expect(checked.ok && checked.heroRef).toBe('out/ocean.png');
    expect(checked.ok && checked.theme.hero).toBe(null);
  });

  it('模型直接吐一段 data URL 的路被堵死，且拒绝文本不指向一件可能没装的工具', () => {
    const problem = problemOf({ ...DRAFT, hero: 'data:image/png;base64,AAAA' });

    // 说清是哪一格、收什么，不教它去调 image_generate——那一块是独立能力，未必装着。
    expect(problem).toContain('hero');
    expect(problem).not.toContain('image_generate');
  });

  it('不给壁纸是正常的：这一条不是必填', () => {
    const checked = checkThemeDraft(DRAFT);

    expect(checked.ok && checked.heroRef).toBeUndefined();
    expect(checked.ok && checked.theme.hero).toBe(null);
  });
});
