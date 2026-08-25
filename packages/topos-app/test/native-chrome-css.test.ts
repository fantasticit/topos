/**
 * 窗口外框那两份样式的**结构审计**。
 *
 * 「好不好看」要眼睛看，无头环境里做不到；这里管的是三件在文本上就能判真假、
 * 而且一旦破掉就会在某个平台上悄悄坏掉的事：
 *
 *  1. **自绘滚动条必须被 `data-scrollbar='styled'` 圈住。** 少了这层限定，
 *     macOS 的 WKWebView 会从 overlay 滚动条（不占布局、静止时收起）切回经典滚动条——
 *     那是把原生的那套顶掉，方向正好反了。属性没写上去时也必须不匹配：JS 还没跑完
 *     的那一帧应该停在系统那套，而不是先画上再说。
 *
 *  2. **这份文件里一个色值字面量都不许有。** 滚动条颜色全部从 `--foreground` 派生，
 *     亮 / 暗两套才会自动都成立。抄一个 hex 进来，暗色下就会剩一条看不见的滑块——
 *     `--danger` 当初正是这么被抄成两份的。
 *
 *  3. **顶部安全区要真的接到侧栏上。** 红绿灯落在窗口左上角 x ∈ [20, 72]，那正是侧栏，
 *     而侧栏第一个元素是折栏按钮。`window-chrome.ts` 算得再对，侧栏不把它加进
 *     `padding-top`，屏幕上就是三颗灯压着一枚按钮。展开与折起是两条规则，**都要算**。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

/** 注释里写满了色值与像素说明，审计前必须先去掉，否则全是误报。 */
function read(name: string): string {
  return readFileSync(path.join(srcDir, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
}

const chrome = read('native-chrome.css');
const sidebar = read('app-sidebar.module.css');

/** 每一条带 `::-webkit-scrollbar` 的选择器，按逗号拆开逐条看。 */
function scrollbarSelectors(css: string): readonly string[] {
  return [...css.matchAll(/([^{}]*::-webkit-scrollbar[^{}]*)\{/g)]
    .flatMap((match) => (match[1] ?? '').split(','))
    .map((one) => one.trim())
    .filter((one) => one !== '');
}

describe('自绘滚动条只在该自绘的那一侧生效', () => {
  it('每一条 ::-webkit-scrollbar 规则都被 data-scrollbar=styled 圈住', () => {
    const selectors = scrollbarSelectors(chrome);

    expect(selectors.length).toBeGreaterThan(0);
    expect(selectors.filter((one) => !one.includes("[data-scrollbar='styled']"))).toEqual([]);
  });

  it('滚动条样式只写在这一份文件里，别处不许再抄一套', () => {
    const strays = ['tokens.css', 'app-shell.module.css', 'app-sidebar.module.css'].filter((name) =>
      read(name).includes('::-webkit-scrollbar'),
    );

    expect(strays).toEqual([]);
  });
});

describe('颜色全部从主题通道派生', () => {
  it('没有 hex 色值，也没有直接写死通道的 hsl()', () => {
    const hex = chrome.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    const rawFunctions = chrome.match(/\b(?:hsl|rgb)a?\((?!var\()/g) ?? [];

    expect([...hex, ...rawFunctions]).toEqual([]);
  });
});

describe('顶部安全区', () => {
  it('CSS 里的兜底是 0——平台判断只有 JS 做得了，写死非 0 会让 Windows 顶部凭空空一条', () => {
    expect(chrome).toMatch(/--titlebar-inset:\s*0px/);
  });

  it('侧栏展开与折起两条规则都把安全区算进了上内边距', () => {
    const paddings = [...sidebar.matchAll(/padding:\s*([^;]+);/g)].map((match) =>
      (match[1] ?? '').replace(/\s+/g, ' ').trim(),
    );

    expect(paddings.filter((one) => one.includes('--titlebar-inset'))).toHaveLength(2);
  });
});

describe('侧栏顶部动作', () => {
  it('品牌标题行垂直居中，动作组在品牌右侧贴到行尾', () => {
    const header = /\.brandHeader\s*\{([^}]*)\}/u.exec(sidebar)?.[1] ?? '';
    const tools = /\.tools\s*\{([^}]*)\}/u.exec(sidebar)?.[1] ?? '';

    expect(header).toMatch(/display:\s*flex/u);
    expect(header).toMatch(/align-items:\s*center/u);
    expect(header).toMatch(/width:\s*100%/u);
    expect(tools).toMatch(/margin-left:\s*auto/u);
  });
});
