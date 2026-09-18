/**
 * 主题喂给界面的那几组 token：**给了就写，没给就撤**。
 *
 * ## 「没给就撤」是这一层的全部要害
 *
 * 主题包（`@topos/plugin-app-theme`）是可以整块摘掉的——组合根不给配置键、宿主那条
 * `desktop.skin.list` 回空表、选择器里只剩五套内置样式。那一刻界面必须**退回内置
 * 样式**，而不是留着上一套主题写在 `html` 上的字体与圆角。
 *
 * 只写不撤的形态是这样的：换回内置样式之后，`--font-mono` 还挂着上一套主题的字体栈，
 * 而 `tokens.css` 里那份缺省**永远轮不到生效**——内联样式压过一切。用户看到的是
 * 「主题换回去了，但代码块还是那个奇怪的字体」，而没有任何一处报错。
 *
 * 这与 `preview.seam` 那条本仓唯一做对了的纪律同源：**缺省一个都不接，不接的结果是
 * 明确的降级而不是错误。**
 *
 * 判据落在**根元素的内联样式上**（写了哪些属性、值是什么），不落在渲染出来的颜色——
 * 后者是表现层，而且 jsdom 不算层叠。
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import { NATIVE_SKIN, type SkinManifest } from '@/shared/theme/skin.js';
import { THEME_TOKEN_PROPERTIES, applyThemeTokens } from '@/shared/theme/theme-tokens.js';

function root(): HTMLElement {
  return document.createElement('html');
}

const DRESSED: SkinManifest = {
  schemaVersion: 1,
  id: 'ocean-night',
  name: '深海',
  origin: 'user',
  appearance: 'dark',
  hero: null,
  colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
  fonts: { sans: 'Inter, system-ui, sans-serif', mono: 'IBM Plex Mono, monospace' },
  typeScale: 1.2,
  radius: { card: 4, chip: 2 },
  tones: { blue: '#0000FF', danger: '#FF0000' },
};

describe('主题给了这几组', () => {
  it('等宽字体写进 --font-mono——这一条是「23 处写死的字体栈」收敛之后唯一的开关', () => {
    const html = root();

    applyThemeTokens(html, DRESSED, DEFAULT_APPEARANCE);

    expect(html.style.getPropertyValue('--font-mono')).toBe('IBM Plex Mono, monospace');
  });

  it('字号倍率乘在用户自己那一档上，不是接管它', () => {
    const html = root();

    applyThemeTokens(html, DRESSED, { ...DEFAULT_APPEARANCE, typeSize: 20 });

    // 20 × 1.2 = 24。用户把字号调大，主题的倍率跟着放大——两者是乘法不是覆盖。
    expect(html.style.getPropertyValue('--type-size')).toBe('24px');
  });

  it('圆角只写主题给的那几档，没给的那几档一个字都不写', () => {
    const html = root();

    applyThemeTokens(html, DRESSED, DEFAULT_APPEARANCE);

    expect(html.style.getPropertyValue('--radius-card')).toBe('4px');
    expect(html.style.getPropertyValue('--radius-chip')).toBe('2px');
    expect(html.style.getPropertyValue('--radius-panel')).toBe('');
  });

  it('色调转成 HSL 通道，因为组件写的是 hsl(var(--tone) / 0.14) 那种带透明度的形式', () => {
    const html = root();

    applyThemeTokens(html, DRESSED, DEFAULT_APPEARANCE);

    expect(html.style.getPropertyValue('--tone-blue')).toBe('240 100% 50%');
    expect(html.style.getPropertyValue('--danger')).toBe('0 100% 50%');
  });
});

/**
 * **界面这一侧认得的色调写法只有一种：六位十六进制。**
 *
 * 盘上那份 `theme.json` 的色调值一路原样走到这里（`writeTones` → `hexToChannel` →
 * `parseHex`），而 `parseHex` 认不出就直接抛，本模块的调用链
 * （`applyAppearance` ← `use-workspace-appearance.ts` 的 effect）上**一个 try/catch
 * 都没有**——换一套主题因此不是「有一格颜色不对」，是整棵渲染树当场炸掉。
 *
 * 所以「盘上一律是六位」不是那一侧的整洁问题，是这一侧的存活条件。主题 schema
 * （`@topos/plugin-app-theme`）收得下 `rgb()` 与八位两种写法，落盘前把它们归一成
 * 六位，这一组用例钉的就是那条归一**必须存在**：没有它，下面这两种写法会原样
 * 走到这里。
 */
describe('色调的跨层约定：盘上那一份必须是六位十六进制', () => {
  it('归一之后的六位值喂进来不抛，且算出的通道与写法无关', () => {
    const html = root();

    applyThemeTokens(
      html,
      { ...DRESSED, tones: { blue: '#0000FF', danger: '#FF0000' } },
      DEFAULT_APPEARANCE,
    );

    expect(html.style.getPropertyValue('--tone-blue')).toBe('240 100% 50%');
    expect(html.style.getPropertyValue('--danger')).toBe('0 100% 50%');
  });

  it('没归一的那两种写法走到这里是抛，不是一格颜色不对', () => {
    expect(() => {
      applyThemeTokens(
        root(),
        { ...DRESSED, tones: { danger: 'rgb(255, 0, 0)' } },
        DEFAULT_APPEARANCE,
      );
    }).toThrow();
    expect(() => {
      applyThemeTokens(root(), { ...DRESSED, tones: { blue: '#0000FFFF' } }, DEFAULT_APPEARANCE);
    }).toThrow();
  });
});

describe('主题没给这几组', () => {
  it('内置样式一个 token 都不写，全部落回 tokens.css 里的缺省', () => {
    const html = root();

    applyThemeTokens(html, NATIVE_SKIN, DEFAULT_APPEARANCE);

    for (const property of THEME_TOKEN_PROPERTIES) {
      expect(html.style.getPropertyValue(property)).toBe('');
    }
    // 字号是**用户那一档**，不是主题给的：摘掉主题不该把它一起摘掉。
    expect(html.style.getPropertyValue('--type-size')).toBe('14px');
  });

  it('从一套带排版的主题换回内置样式，上一套写下的每一个 token 都被撤掉', () => {
    const html = root();
    applyThemeTokens(html, DRESSED, DEFAULT_APPEARANCE);

    applyThemeTokens(html, NATIVE_SKIN, DEFAULT_APPEARANCE);

    for (const property of THEME_TOKEN_PROPERTIES) {
      expect(html.style.getPropertyValue(property)).toBe('');
    }
    // 倍率也一起撤：换回内置样式之后字号回到用户那一档，而不是停在 1.2 倍上。
    expect(html.style.getPropertyValue('--type-size')).toBe('14px');
  });

  it('主题包整块摘掉（清单里连字段都没有）时字号仍是用户那一档，不是崩', () => {
    const html = root();
    const bare: SkinManifest = { ...DRESSED, fonts: undefined, typeScale: undefined };

    applyThemeTokens(html, bare, { ...DEFAULT_APPEARANCE, typeSize: 17 });

    expect(html.style.getPropertyValue('--type-size')).toBe('17px');
    expect(html.style.getPropertyValue('--font-mono')).toBe('');
  });
});

describe('正文字体：用户调过的那一档压过主题', () => {
  it('用户没动过字体时，主题的 sans 生效', () => {
    const html = root();

    applyThemeTokens(html, DRESSED, DEFAULT_APPEARANCE);

    expect(html.style.getPropertyValue('--font')).toBe('Inter, system-ui, sans-serif');
  });

  /*
   * **这条断言曾经把一个 bug 钉成了规格。**
   *
   * 它此前断言 `--font` 是空——用例名说的是「主题碰不动它」，而空的实际后果是
   * **用户挑的那一档也没被写下去**：`THEME_TOKEN_PROPERTIES` 每次先撤 `--font`，
   * 撤完没人再写，于是回落到 `tokens.css` 的缺省。设置里那一格因此完全不起作用，
   * 与用例名承诺的恰好相反。
   *
   * 等宽字体那一半从一开始就是对的（`monoChosen` 时把用户那一档写下去），
   * 而同一个函数的正文字体这一半漏了——两者的注释还写着「逐字相同」。
   */
  it('用户自己挑过字体时，写下去的就是他挑的那一档', () => {
    const html = root();

    applyThemeTokens(html, DRESSED, { ...DEFAULT_APPEARANCE, font: 'Georgia, serif' });

    expect(html.style.getPropertyValue('--font')).toBe('Georgia, serif');
  });

  /*
   * **写下去了不等于用得上。**
   *
   * 上面那一条只判「`--font` 里是那串字」，而用户报的第二次是：本机装着
   * `OPPO Sans 4.0` 这个家族，填进去之后整个界面纹丝不动。因为 `4.0` 以数字开头、
   * 不是合法的 CSS 标识符，**整条 `font-family` 当场作废**并静默回落到 UA 字体——
   * token 写得好好的，屏幕上一个像素没动，也没有任何一处报错。
   *
   * 所以这一条的判官是**浏览器收不收**（jsdom 的 cssstyle 按 CSS 语法校验
   * `font-family`，不合法的整条丢掉、读回来是空串），不是「串长什么样」。
   */
  it('写下去的那一串，浏览器真的收得下', () => {
    const html = root();

    applyThemeTokens(html, NATIVE_SKIN, { ...DEFAULT_APPEARANCE, font: 'OPPO Sans 4.0' });

    const probe = document.createElement('div');
    probe.style.fontFamily = html.style.getPropertyValue('--font');
    expect(probe.style.fontFamily).not.toBe('');
  });

  /*
   * 下面两条是变异检验逼出来的：四个写入点当初只有正文那一个被证明接上了，把等宽
   * 那一个和主题那一条的拼装摘掉，用例一条都不红——**接了线没人证明，等于没接**。
   */
  it('等宽那一格也收得下', () => {
    const html = root();

    applyThemeTokens(html, NATIVE_SKIN, { ...DEFAULT_APPEARANCE, monoFont: 'OPPO Sans 4.0' });

    const probe = document.createElement('div');
    probe.style.fontFamily = html.style.getPropertyValue('--font-mono');
    expect(probe.style.fontFamily).not.toBe('');
  });

  /* 主题包是第三方给的，它那份字体栈同样可能带着一个不合法的家族名。 */
  it('主题自己给的字体栈也要过这一道', () => {
    const html = root();
    const odd: SkinManifest = { ...DRESSED, fonts: { sans: 'Some Face 4.0', mono: 'Mono 2.0' } };

    applyThemeTokens(html, odd, DEFAULT_APPEARANCE);

    const sans = document.createElement('div');
    sans.style.fontFamily = html.style.getPropertyValue('--font');
    const mono = document.createElement('div');
    mono.style.fontFamily = html.style.getPropertyValue('--font-mono');
    expect(sans.style.fontFamily).not.toBe('');
    expect(mono.style.fontFamily).not.toBe('');
  });

  it('用户挑过字体时主题的 sans 不生效——优先级仍然是用户压过主题', () => {
    const html = root();

    applyThemeTokens(html, DRESSED, { ...DEFAULT_APPEARANCE, font: 'Georgia, serif' });

    expect(html.style.getPropertyValue('--font')).not.toBe(DRESSED.fonts?.sans);
  });
});
