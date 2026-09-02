/**
 * **引用的每一个 `--tone-*` 都得在调色板里真的存在。**
 *
 * ## 用户报的现象
 *
 * 「展示详细内容的时候有的条目没有背景，导致渲染不对。」
 *
 * ## 根因
 *
 * `context-usage-popover.module.css` 里写着 `background: hsl(var(--tone-purple))`，而
 * `tokens.css` 那张调色板上**没有 `--tone-purple`**（紫色那一档叫 `--tone-violet`）。
 * 未定义的变量让整条 `hsl()` 失效，于是那一档的圆点与条形段**一点背景都没有**——
 * 而它恰好是「对话消息」，几乎每次打开都在。
 *
 * 拼错一个变量名不会报错、不会告警，`tsc` 与 eslint 都看不见 CSS 变量：这类洞唯一的
 * 出口就是有人肉眼发现某块颜色没了。
 *
 * ## 判据落在"引用的都定义过"，不落在颜色值
 *
 * 断言色值是表现层（`topos/no-presentation-assertion` 也禁），而且色值本来就该随主题
 * 变。这里问的是**结构**：调色板是唯一的颜色入口（`rules/frontend-theming.md`），
 * 那么引用一个它没有的名字就是错的，与那个名字该是什么颜色无关。
 *
 * 扫的是整棵样式树而不是单个文件：同一个拼写错误在别处犯一次，症状一模一样。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

/** 调色板那一份。**唯一的定义处**，所以也只读这一个文件。 */
const PALETTE = 'tokens.css';

function cssFiles(): readonly string[] {
  return readdirSync(SRC)
    .filter((name) => name.endsWith('.css'))
    .map((name) => path.join(SRC, name));
}

function textOf(file: string): string {
  return readFileSync(file, 'utf8');
}

/** 声明出来的那些（`--tone-x: …`）。 */
function definedTones(): ReadonlySet<string> {
  const found = new Set<string>();
  for (const match of textOf(path.join(SRC, PALETTE)).matchAll(/(--tone-[\w-]+)\s*:/g)) {
    found.add(match[1] as string);
  }
  return found;
}

/** 被 `var()` 引用的那些，带上出处——报错时要说得出是哪个文件。 */
function referencedTones(): readonly { readonly file: string; readonly name: string }[] {
  const out: { file: string; name: string }[] = [];
  for (const file of cssFiles()) {
    for (const match of textOf(file).matchAll(/var\(\s*(--tone-[\w-]+)/g)) {
      out.push({ file: path.basename(file), name: match[1] as string });
    }
  }
  return out;
}

describe('调色板是颜色的唯一入口', () => {
  it('样式里引用的每个 --tone-* 都在 tokens.css 里定义过', () => {
    const defined = definedTones();
    const missing = referencedTones().filter((one) => !defined.has(one.name));

    expect(missing).toEqual([]);
  });

  /**
   * **这份审计自己得有牙。** 上面那条在两个集合都为空时同样是绿的——而那正是它
   * 悄悄失效的样子（正则改坏、目录挪走）。这里钉住"确实扫到了东西"。
   */
  it('确实扫到了调色板与引用，不是在拿两个空集合比', () => {
    expect(definedTones().size).toBeGreaterThan(5);
    expect(referencedTones().length).toBeGreaterThan(10);
  });
});
