/**
 * **主题网格里每一张卡片必须一样高。**
 *
 * 此前三处各自制造高度差，叠在一起后整排没有两张是齐的：
 *
 *  1. `.meta` 是**纵向**排列，选中时多出「使用中」一行 → **选中的那张比别的高一截**；
 *  2. `.meta` 没有 `border-top` 而 `.nativeBar` 有 → 两类卡片先天差 1px；
 *  3. 外框两套：`.pick` 自己写 `border-radius: 12px`，`.nativeCard` 跟着 antd 默认。
 *
 * 外加一条肉眼可见的：`.name` 不禁换行，而网格最窄一列 148px、「原生」旁边还站着配色
 * 切换器——那两个字被挤成上下两行，卡片跟着变高。
 *
 * 高度是布局属性，jsdom 量不出来（CSS Module 的类名是代理对象，样式表根本没加载），
 * 所以这条审计从**源码**那一侧钉住"两类卡片共用同一套盒子"这件结构事实。
 * 真实高度在 Chrome 里量过：改后 `[data-skin-option]` 只有一种高度、「原生」占 1 行。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..',
    'src',
    'features/preferences/ui/theme-center.module.css',
  ),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

/** 取一条选择器的声明块正文。找不到即空串——调用方据此判"规则没了"。 */
function blockOf(selector: string): string {
  const at = css.indexOf(selector);
  if (at < 0) {
    return '';
  }
  const open = css.indexOf('{', at);
  return open < 0 ? '' : css.slice(open + 1, css.indexOf('}', open));
}

describe('两类卡片共用同一套盒子', () => {
  it('页脚是同一条规则，且高度写死而不是下限', () => {
    const footer = blockOf('.nativeBar,\n.meta {');

    expect(footer).not.toBe('');
    // `min-height` 只保证下限，内容一多照样顶开——而"顶开"正是要根治的形态。
    expect(footer).toMatch(/(^|\s)height:\s*44px/);
    expect(footer).not.toMatch(/min-height:/);
  });

  it('页脚是一行，不是两行', () => {
    expect(blockOf('.nativeBar,\n.meta {')).toMatch(/flex-direction:\s*row/);
  });

  it('外框是同一条规则', () => {
    const frame = blockOf('.nativeCard,\n.pick {');

    expect(frame).not.toBe('');
    expect(frame).toMatch(/border-radius:/);
    expect(frame).toMatch(/border:\s*1px/);
  });

  it('`.meta` 与 `.pick` 不再各自定义一套盒子', () => {
    /*
     * `.meta` 只许作为**分组选择器的一员**出现（`.nativeBar, .meta`）——单独一条
     * `.meta { ... }` 就意味着页脚又有了两套定义，而那正是高度分叉的起点。
     * 判据看它前面紧挨着的是不是 `.nativeBar,`：分组经 prettier 换行后
     * `.meta {` 照样在行首，光看行首是判不出来的。
     */
    const standalone = [...css.matchAll(/(^|\n)([^\n{}]*)\.meta\s*\{/g)].filter(
      (hit) => !/\.nativeBar\s*,\s*$/.test(css.slice(0, hit.index ?? 0)),
    );

    expect(standalone).toEqual([]);
  });

  it('`.pick` 自己那条只剩过渡与状态，不再重复定义外框', () => {
    /*
     * 只能找**单独**那条 `.pick { ... }`：`indexOf('.pick {')` 会先撞上分组里的那一个
     * （`.nativeCard,\n.pick {`），而那条本来就该有圆角。
     */
    const own = [...css.matchAll(/(^|\n)\.pick\s*\{([^}]*)\}/g)].filter(
      (hit) => !/\.nativeCard\s*,\s*$/.test(css.slice(0, hit.index ?? 0)),
    );

    expect(own).toHaveLength(1);
    expect(own[0]?.[2] ?? '').not.toMatch(/border-radius:|border:\s*1px/);
  });
});

describe('名字不许换行', () => {
  it('单行加省略号，且允许横向收缩', () => {
    const name = blockOf('.name {');

    expect(name).toMatch(/white-space:\s*nowrap/);
    expect(name).toMatch(/text-overflow:\s*ellipsis/);
    // flex 子项默认不肯缩到内容宽度以下，缺这一行省略号永远不出现。
    expect(name).toMatch(/min-width:\s*0/);
  });

  it('「使用中」不参与收缩——被挤掉的话选中态就看不出来了', () => {
    expect(blockOf('.using {')).toMatch(/flex:\s*0 0 auto/);
  });
});

/**
 * **谁是网格格子，决定了谁被行高拉满。**
 *
 * 上面那组把「页脚同高、外框同规则」全钉住了，却漏掉这一件：原生卡的 `.nativeCard`
 * 直接就是格子，被行高拉满；皮肤卡外面为了放删除钮包了一层 `.card`，于是格子变成了
 * `.card`，而里面的 `.pick` 只按内容算高。
 *
 * 实测差 6px（皮肤卡 118 = 1 + 预览 72 + 页脚 44 + 1；行高 124 由「从图片创建」那一格的
 * `min-height` 定），现象是同一排里**包过层的卡片底下空一条**——而上面那一整组审计
 * 当时全是绿的。**两层都要把高度传下去，少一层就漏**，所以这里两条分开断。
 */
describe('包了一层的卡也要撑满自己那一格', () => {
  it('包装层把高度传下去', () => {
    expect(blockOf('.card {')).toMatch(/height:\s*100%/);
  });

  it('包装层里面那张卡也把高度传下去', () => {
    /*
     * 只能找**单独**那条 `.pick { ... }`：`indexOf('.pick {')` 会先撞上分组里的那一个
     * （`.nativeCard,\n.pick {`），而那条管的是外框、本来就不该写 `height`。
     */
    const own = [...css.matchAll(/(^|\n)\.pick\s*\{([^}]*)\}/g)].filter(
      (hit) => !/\.nativeCard\s*,\s*$/.test(css.slice(0, hit.index ?? 0)),
    );

    expect(own).toHaveLength(1);
    expect(own[0]?.[2] ?? '').toMatch(/height:\s*100%/);
  });
});
