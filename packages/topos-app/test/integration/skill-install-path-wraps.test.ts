/**
 * **安装技能那张卡上的路径要断得了行。**
 *
 * 实测形态：挑一个压缩包之后，完整路径落在 `.label` 那一格（`SkillInstaller.tsx` 的
 * `PickSummary`——选目录时路径进 `.value`，选压缩包时名字进 `.value`、路径落到
 * `.label`），而那一格当时没有任何断词规则。`.summary` 是 flex 容器，flex 子项的
 * `min-width: auto` 等于它的 min-content 宽；一条不含空格、连字符、中文的路径
 * （`/Users/…/myveryverylongskillbundlename`）的 min-content 就是整条，于是它把弹窗
 * 顶穿。Chrome 实测：**溢出 160px**，补上规则之后断成两行、不再溢出。
 *
 * ## 这一层守什么、不守什么
 *
 * 这个包跑在 jsdom 上，而 jsdom **不做布局**——`getBoundingClientRect` 全是 0，
 * "有没有顶穿弹窗"在这里根本量不出来。所以这条用例守的是**规则在不在**，不是渲染
 * 结果；渲染结果由 Chrome 量过（上面那两个数字）。同一条坦白 `test/css-cascade.ts`
 * 的文件头也写过：那一层守的是层叠，不是渲染。
 *
 * 它仍然杀得死真正会复发的那个变异——有人把这条规则删掉、或"顺手"换成
 * `min-width: 0`（实测那一档不再顶穿，但**文字被裁掉而不是换行**，比顶穿更糟：
 * 顶穿至少看得见）。判据因此不是"有没有写点什么"，而是**这条属性的值能不能在
 * 无断点长串上断行**。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const CSS = readFileSync(
  path.join(srcDir, 'features/skill-catalog/ui/skill-installer.module.css'),
  'utf8',
);

/**
 * 一个类选择器那一块声明的正文。**只取顶层的那一块**，够这份文件用
 * （里面没有媒体查询，也没有同名的第二块）。
 */
function blockOf(selector: string): string {
  const at = CSS.indexOf(`${selector} {`);
  if (at === -1) {
    return '';
  }
  const from = CSS.indexOf('{', at);
  const to = CSS.indexOf('}', from);
  return CSS.slice(from + 1, to);
}

/**
 * 这一块里有没有一条**真的能在无断点长串上断行**的声明。
 *
 * 只认这两个值：`overflow-wrap: anywhere` 与 `word-break: break-all`——两者都参与
 * min-content 计算，因此在 flex 子项这一处才起作用。`overflow-wrap: break-word`
 * **不算**：它不改 min-content，flex 子项照样顶穿；`min-width: 0` 更不算，
 * 那一档是把字裁掉。
 */
function wraps(block: string): boolean {
  const flat = block.replace(/\s+/g, ' ');
  return /overflow-wrap:\s*anywhere/.test(flat) || /word-break:\s*break-all/.test(flat);
}

describe('技能安装卡片上的路径', () => {
  it('摆压缩包路径的那一格断得了行', () => {
    expect(wraps(blockOf('.label'))).toBe(true);
  });

  it('摆目录路径的那一格也断得了行', () => {
    expect(wraps(blockOf('.value'))).toBe(true);
  });

  it('两格都真的存在——选择器改了名，上面两条不许悄悄变成空转', () => {
    expect(blockOf('.label').trim()).not.toBe('');
    expect(blockOf('.value').trim()).not.toBe('');
  });
});
