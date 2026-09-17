import { describe, expect, it } from 'vitest';

import {
  NATIVE_SKIN,
  NATIVE_STYLES,
  extractPalette,
  hexToChannel,
  nativeSkinOf,
  skinToChannels,
  surfaceFromSkin,
} from '@/shared/theme/skin.js';
import { THEME_ROLES } from '@/shared/theme/theme.js';

function solidImage(r: number, g: number, b: number, size = 8): { data: Uint8ClampedArray } {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = r;
    pixels[i + 1] = g;
    pixels[i + 2] = b;
    pixels[i + 3] = 255;
  }
  return { data: pixels };
}

describe('从像素取皮肤色板', () => {
  it('同一张饱和图两次结果相同，并按亮度定深浅', () => {
    const coral = solidImage(240, 160, 80);
    const first = extractPalette(coral);
    const second = extractPalette(coral);
    expect(first).toEqual(second);
    expect(first.appearance).toBe('light');
    expect(first.colors.accent).toMatch(/^#[0-9A-F]{6}$/);
    expect(first.colors.accent).not.toBe('#24C9D7');
  });

  it('暗饱和图走 dark，灰图回落默认主色', () => {
    const night = extractPalette(solidImage(40, 48, 140));
    expect(night.appearance).toBe('dark');
    const gray = extractPalette(solidImage(200, 200, 200));
    expect(gray.colors.accent).toBe('#24C9D7');
    expect(gray.appearance).toBe('light');
  });
});

describe('四色映射到语义面', () => {
  it('text/surface/accent 分别落到 foreground/card/brand，且七角色齐全', () => {
    const colors = {
      accent: '#E0B458',
      secondary: '#7A86D8',
      surface: '#171A2E',
      text: '#F0E6C8',
    };
    const surface = surfaceFromSkin(colors, 'dark');
    expect(THEME_ROLES.every((role) => surface[role].startsWith('hsl('))).toBe(true);
    expect(surface.foreground).toBe(surfaceFromSkin(colors, 'dark').foreground);
    const channels = skinToChannels(colors, 'dark');
    expect(channels.card).not.toBe(channels.background);
    expect(channels.brand).toBe(channels.accent);
    const shifted = skinToChannels({ ...colors, accent: '#FF4D4F', secondary: '#13C2C2' }, 'dark');
    expect(shifted.muted).not.toBe(channels.muted);
    expect(shifted.border).not.toBe(shifted.card);
    expect(surface.subtle).not.toBe(surface.foreground);
    expect(surface.subtle).not.toBe(surface.card);
  });
});

/**
 * **分割线由表面色混文字色得到，不混主色。**
 *
 * 旧公式 `mix(surface, accent, 0.32)` 给每一条分割线掺 32% 主色：压测的 50 份外部主题
 * 里 36 份的派生边框饱和度明显高于作者手定的 `line`（饱和度差中位 +0.215），而 32 份的
 * 作者把 `line` 定成了近中性——**绝对多数真实主题作者不要彩色分割线，而那条公式让他们
 * 没得选**。
 *
 * 新公式跟着主题的明暗走而不跟着色相走，与 `surfaceFromSkin` 里 `fill` / `fillHover`
 * 已经在用的那条同源。混比由压测定（`assets/audit-palettes.mjs`）：0.14 让派生值与作者
 * 手定的 `line` 的中位差落到 13.8，也就是「肉眼几乎分不出」那一档（< 25），而旧公式是
 * 41.3。**钉的是这一档，不是这个数**——换一批对照向量会得到略微不同的最优值。
 */
describe('分割线派生公式', () => {
  /*
   * 三组固定输入取自 `assets/reference-palettes.json` 的三份，`surface` 取各自的
   * `panel`（这三份都是不透明的，降到本仓四通道时不必合成）：
   *
   *  - `chainsaw-man-1`：主色是高饱和的红（`#e41111`），作者的 `line` 是近中性的 `#413d3d`
   *    ——旧公式在这一份上最刺眼；
   *  - `lol`：同一档形态的暗色主题，主色 `#ca4142`；
   *  - `doraemon-sunset-vacant-lot`：亮色那一档，主色 `#B65F3B`。
   */
  it('暗色高饱和主题：边框落回近中性，与作者手定的那一条几乎重合', () => {
    const channels = skinToChannels(
      { accent: '#E41111', secondary: '#D72F2F', surface: '#201B1B', text: '#F2EEEE' },
      'dark',
    );

    // 作者手定的 line 是 #413D3D，也就是 `0 4% 25%`——派生值与它只差两个亮度百分点。
    expect(channels.border).toBe('0 4% 23%');
  });

  it('同一档的另一份暗色主题', () => {
    const channels = skinToChannels(
      { accent: '#CA4142', secondary: '#CB8AB1', surface: '#1E1C1D', text: '#F1EFEF' },
      'dark',
    );

    expect(channels.border).toBe('334 2% 23%');
  });

  it('亮色那一档', () => {
    const channels = skinToChannels(
      { accent: '#B65F3B', secondary: '#6F6674', surface: '#FFF7ED', text: '#4A3432' },
      'light',
    );

    expect(channels.border).toBe('28 27% 86%');
  });

  it('边框跟着文字色走，不跟着主色走——这是本次改公式的全部要点', () => {
    const base = { accent: '#E41111', secondary: '#D72F2F', surface: '#201B1B', text: '#F2EEEE' };
    const channels = skinToChannels(base, 'dark');

    // 主色换成一个完全不同的色相，边框一个字都不动。
    expect(skinToChannels({ ...base, accent: '#13C2C2' }, 'dark').border).toBe(channels.border);
    // 文字色换了，边框跟着走。
    expect(skinToChannels({ ...base, text: '#EEF2FF' }, 'dark').border).not.toBe(channels.border);
  });

  it('高饱和主色的主题不再掺出一条彩色分割线', () => {
    const saturation = (channel: string): number => Number(/ (\d+)%/.exec(channel)?.[1] ?? '0');
    const channels = skinToChannels(
      { accent: '#E41111', secondary: '#D72F2F', surface: '#201B1B', text: '#F2EEEE' },
      'dark',
    );

    // 作者手定的 #413D3D 饱和度是 4%。压测里 32/50 的作者把 line 定成饱和度 < 0.15 的近中性。
    expect(saturation(channels.border)).toBeLessThan(15);
    expect(saturation(channels.accent)).toBeGreaterThan(80);
  });
});

describe('第二强调色', () => {
  const BASE = {
    accent: '#E0B458',
    secondary: '#7A86D8',
    surface: '#171A2E',
    text: '#F0E6C8',
  };

  it('不给时 brand 仍然等于 accent——四通道的旧主题一个像素都不动', () => {
    const channels = skinToChannels(BASE, 'dark');

    expect(channels.brand).toBe(channels.accent);
  });

  it('给了就是 brand 自己那一格：两个 role 不再被迫共用一个颜色', () => {
    const channels = skinToChannels({ ...BASE, accentAlt: '#FF4D4F' }, 'dark');

    expect(channels.brand).not.toBe(channels.accent);
    expect(channels.brand).toBe(hexToChannel('#FF4D4F'));
    // 只动 brand：accent 那一格照旧是主色，别的通道一个都不跟着走。
    expect(channels.accent).toBe(hexToChannel(BASE.accent));
    const plain = skinToChannels(BASE, 'dark');
    expect(channels.border).toBe(plain.border);
    expect(channels.muted).toBe(plain.muted);
  });

  it('antd 的主色与链接色跟着走：这一条是这个通道唯一的落点', () => {
    const surface = surfaceFromSkin({ ...BASE, accentAlt: '#FF4D4F' }, 'dark');

    expect(surface.brand).toBe(`hsl(${hexToChannel('#FF4D4F')})`);
  });
});

describe('原生皮肤', () => {
  it('无壁纸、id 为 native', () => {
    expect([NATIVE_SKIN.id, NATIVE_SKIN.origin, NATIVE_SKIN.hero]).toEqual([
      'native',
      'native',
      null,
    ]);
  });

  it('内置几套风格，都能按 id 找回，且都没有壁纸', () => {
    // 内置样式是明确的产品清单。钉死而不是给下界：
    // 再加一个内置样式是一次产品决定，该由改的人来更新这个数。
    expect(NATIVE_STYLES.length).toBe(4);
    expect(NATIVE_STYLES.every((style) => style.origin === 'native' && style.hero === null)).toBe(
      true,
    );
    expect(nativeSkinOf('native-paper')?.id).toBe('native-paper');
    expect(nativeSkinOf('native-ink')?.name).toBe('墨水');
    expect(nativeSkinOf('missing')).toBeUndefined();
  });
});
