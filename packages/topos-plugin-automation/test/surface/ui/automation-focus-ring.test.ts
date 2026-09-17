/**
 * **编辑页左栏那两格聚焦时的视觉：不描边，但看得见光标。**
 *
 * 用户报的是名称那一格：一被聚焦就套一圈蓝框。**它有两个来源，各自要被压住一条**：
 *
 *  1. antd 6 给无边框输入框留的焦点环
 *     （`:where(…).ant-input-borderless:focus-visible { outline: … }`）。`:where()` 不计
 *     权重，所以它是 **(0,2,0)**。
 *  2. 宿主的 `ui-material.css` 给所有输入框铺的那圈内描边
 *     （`:root .ant-input:focus { box-shadow: inset 0 0 0 2px … }`），权重 **(0,3,0)**。
 *     **这一条才是用户截图里那圈蓝框**，而它当初漏掉了——量它的预览页没有引
 *     `ui-material.css`（那份只由 `src/main.tsx` 引），于是预览里一片干净、应用里照旧有框。
 *
 * 所以这一份钉的是**权重**，不是某个字面前缀：只要这条规则的权重压得过 (0,3,0)，
 * 上面两条就都输。写死"必须带 `.compose`"是把手段当成了判据——`.compose .title:focus`
 * 恰好也是 (0,3,0)，与第二条**打平**，而打平时赢的是后注入的那一份（实测是宿主那份），
 * 于是它完全符合"带 `.compose`"这个写法、却什么都没压住。
 *
 * **真判据仍然是浏览器里量出来的那组数**（引了 `ui-material.css` 的预览页上实测：
 * 聚焦时 `outlineStyle: none`、`boxShadow: none`、`borderTopWidth: 0px`，且
 * `document.activeElement` 仍是那个输入框——焦点没丢；Chromium 与 WebKit 两个引擎都验过）。
 * jsdom 里 CSS Module 不生效、没有布局引擎，坏的和好的长得一模一样。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** 注释里也会出现选择器的字样（讲它为什么这么写），先剥掉再比对。 */
const css = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../src/surface/ui/automation-editor.module.css',
  ),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//gu, '');

/** 声明块里那几条属性，压成一行好比对。 */
function declarationsOf(selector: RegExp): string {
  const match = new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`, 'u').exec(css);
  return (match?.[1] ?? '').replace(/\s+/gu, ' ').trim();
}

/**
 * 一条选择器的权重（b = 类 / 属性 / 伪类，c = 元素 / 伪元素）。
 *
 * 只数这一份文件里真会出现的那几种形态，不写一个通用的 CSS 解析器：`:root` 是伪类、
 * `.x` 是类、`[attr]` 是属性、裸元素名算 c。够用，且看得懂。
 */
function weightOf(selector: string): { b: number; c: number } {
  const b =
    (selector.match(/\.[a-zA-Z_-][\w-]*/gu) ?? []).length +
    (selector.match(/\[[^\]]+\]/gu) ?? []).length +
    (selector.match(/:(?!:)[a-zA-Z-]+/gu) ?? []).length;
  const c = (selector.match(/(?:^|[\s>+~])[a-zA-Z][\w-]*/gu) ?? []).length;
  return { b, c };
}

/** 它压得过那一条吗（同 b 时比 c，b 更大直接赢）。 */
function beats(selector: string, rival: { b: number; c: number }): boolean {
  const own = weightOf(selector);
  return own.b > rival.b || (own.b === rival.b && own.c > rival.c);
}

/** 宿主 `ui-material.css` 里那条 `:root .ant-input:focus` 的权重。 */
const HOST_INPUT_FOCUS = { b: 3, c: 0 } as const;

describe('左栏两格的焦点环', () => {
  it('名称那一格聚焦时不描边、也不带阴影', () => {
    expect(declarationsOf(/\.compose \.title:focus\b/u)).toBe('outline: none; box-shadow: none;');
  });

  it('三条选择器的权重都压得过宿主那条内描边', () => {
    const blocks = css.split('{');
    const head = blocks[blocks.findIndex((part) => part.includes('.title:focus'))] ?? '';
    const selectors = head
      .split(',')
      .map((one) => one.trim())
      .filter((one) => one.includes('.title:focus'));
    expect(selectors.length).toBe(3);
    for (const selector of selectors) {
      expect({ selector, beats: beats(selector, HOST_INPUT_FOCUS) }).toEqual({
        selector,
        beats: true,
      });
    }
  });

  it('提示词那一格照旧不描边（上一轮那条没被动过）', () => {
    expect(declarationsOf(/\.prompt \[data-automation-prompt\]:focus-visible/u)).toBe(
      'outline: none;',
    );
  });
});

/**
 * **占位语不许再是一层浮层。**
 *
 * 光标看不见这件事，用户报了三次。根因不是样式没调好，是结构：`MentionTextArea`
 * 当时把占位语渲染成一个 `position: absolute; z-index: 1` 的 `<span>`，摞在可编辑层
 * 上面；这一栏把内边距收成 0 之后两层逐像素重合（实测都在 x=47），空态点进去那根
 * 光标整个被「#」盖住。
 *
 * 上一轮的修法是给可编辑层也抬一档 `z-index` 去赢层叠顺序——**那是拿层叠顺序去修
 * 一个本来就不该存在的遮挡**，而且它只在这一栏成立：任何一处再用到这个组件，同一个
 * 坑要重挖一遍。现在占位语由 `@tiptap/extension-placeholder` 画成空段落上的
 * `::before`，和正文同层同盒、`height: 0`，遮挡这件事不复存在。
 *
 * 所以这一份钉的是**那四条特例全部消失**：只要有人把浮层写回来，这几条 workaround
 * 迟早跟着回来，而它们回来时没有任何一处会报错。
 *
 * **光标本身仍然测不了**：Playwright 的截图（无头与有头都试过、拿旁边那个普通输入框
 * 做过对照）一律不画光标，八帧连拍全同。判据是 `getSelection()` 的读数与层叠关系。
 */
describe('提示词那一格的占位语', () => {
  it('不再靠 z-index 去压占位语', () => {
    expect(declarationsOf(/\.prompt \[data-automation-prompt\](?!:)/u)).not.toContain('z-index');
  });

  it('不再给浮层占位语打补丁（那个浮层已经不存在）', () => {
    expect(css).not.toContain("span[aria-hidden='true']");
  });
});
