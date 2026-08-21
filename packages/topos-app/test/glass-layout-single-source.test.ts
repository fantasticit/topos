/**
 * **玻璃壳的内容层，布局只许有一处定义。**
 *
 * 实测撞到的形态：侧栏底部那一行（「本地 · 设置」）在开了玻璃的主题下贴着底，
 * 换成不开玻璃的主题就跑到会话列表正下方，底下空一大片。
 *
 * 根因是同一件事被写了两遍然后漂移：`[data-glass-layer='content']` 的基础规则给了
 * `width` / `min-height` 却**没给 `height`**，而 `html[data-glass='on']` 那一份把
 * 同样几条又抄了一遍、且多了个 `height: 100%`。于是内容层只有在玻璃开着时才撑满，
 * 而 `.sider` 的 `height: 100%` 是相对它算的——父级塌了，`margin-top: auto` 就没有
 * 多余空间可推，设置那一行自然停在列表底下。
 *
 * 光补一个 `height` 治不住：两份声明还在，下一次照样从某一条开始分岔。所以布局全部
 * 收进基础规则，玻璃那一份**只留它真正要覆盖的东西**——`z-index`，因为玻璃开着时
 * 内容要压在三个装饰层上面。
 *
 * 这条审计钉的就是「别再抄回去」。它拦不住有人把布局改错，但拦得住布局重新变成两份。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

/** 决定「这个盒子多大、里面怎么排」的属性。颜色与层叠不在其列。 */
const LAYOUT_PROPERTIES = [
  'height',
  'width',
  'min-height',
  'display',
  'flex-direction',
  'position',
] as const;

/** 取出一条选择器的声明块。找不到即返回 undefined——调用方据此判"规则没了"。 */
function declarationsOf(css: string, selector: string): string | undefined {
  const at = css.indexOf(selector);
  if (at < 0) {
    return undefined;
  }
  const open = css.indexOf('{', at);
  const close = css.indexOf('}', open);
  return open < 0 || close < 0 ? undefined : css.slice(open + 1, close);
}

describe('玻璃壳内容层的布局', () => {
  const css = readFileSync(path.join(srcDir, 'tokens.css'), 'utf8');

  it('基础规则自己就撑得满——不靠玻璃那一份补高度', () => {
    const base = declarationsOf(css, "[data-glass-layer='content'] {");

    expect(base).toBeDefined();
    // `height` 缺席正是那个 bug：父级塌掉，子元素的 `height: 100%` 解析不出确定值。
    expect(base).toContain('height: 100%');
  });

  it('玻璃那一份不再重复声明布局——它只负责把内容压在装饰层上面', () => {
    const glass = declarationsOf(css, "html[data-glass='on'] [data-glass-layer='content'] {");

    expect(glass).toBeDefined();
    const repeated = LAYOUT_PROPERTIES.filter((property) =>
      new RegExp(`(^|;|\\s)${property}\\s*:`).test(glass ?? ''),
    );
    expect(repeated).toEqual([]);
    // 它仍然要管层叠：三个装饰层是绝对定位的，内容不压上去就会被盖住。
    expect(glass).toContain('z-index');
  });
});
