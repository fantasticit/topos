/**
 * **用户设了图片主题时，协作面让壁纸透出来；它里面的浮层与输入井不让。**
 *
 * 用户原话：「agent 协作中心整体都看不到（壁纸）。」根因是这块面的每一栏都各刷了一层
 * 不透明的 `--card`——面、顶栏、两条导轨、成员栏，一层压一层，壁纸一个像素都到不了。
 *
 * 治法不是在这份样式里再补一条 `[data-bg-image='on']` 的例外（那只会让「别处也要记得
 * 加一条」这类错误再来一次），而是让它们读 `--surface-content`：那一格在壁纸档是透明的，
 * 底由工作纸画一次。浓度与对比度的数钉在 `@topos/app` 的 `wallpaper-surfaces.test.ts`，
 * 这里守的是**这块面接上了没有**，以及**哪几处刻意没接**。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SHEET = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../src/surface/collaboration-pane.module.css',
  ),
  'utf8',
  // 注释里写满了色值与被否掉的旧写法，不去掉全是误报。
).replace(/\/\*[\s\S]*?\*\//gu, '');

/** 某个类选择器那一块里 `background` 最终写的是什么。 */
function backgroundOf(className: string): string | undefined {
  const block = new RegExp(`(?:^|[,}])\\s*\\.${className}\\s*\\{([^}]*)\\}`, 'u').exec(SHEET);
  return /background:\s*([^;]+);/u.exec(block?.[1] ?? '')?.[1]?.trim();
}

describe('协作面在壁纸档的让位', () => {
  /**
   * 整块面、顶栏、分区导轨、群组导轨、成员栏——这五张是**内容面**，底下压着的是壁纸。
   * 少接一处，那一栏就会在壁纸上留一条不透明的白带，而不会有任何东西报错。
   */
  it('五张内容面都读同一个 token', () => {
    for (const surface of ['workbench', 'topbar', 'sectionNav', 'groupRail', 'roster']) {
      expect(backgroundOf(surface)).toBe('var(--surface-content)');
    }
  });

  /**
   * **让位只给内容层。** 引用选择器是浮层（它自己带 `z-index` 与投影），输入面与搜索框
   * 是"井"——三者底下压着的都是这块面上的字，不是壁纸。跟着透的结果不是露出壁纸，
   * 是两段字叠在一起。
   *
   * 变异：把 `.referencePicker` 一并改成 `var(--surface-content)`，这一条红。
   */
  it('浮层与输入井仍是实色', () => {
    for (const solid of ['referencePicker', 'composer', 'taskSearch']) {
      expect(backgroundOf(solid)).toBe('hsl(var(--card))');
    }
  });
});
