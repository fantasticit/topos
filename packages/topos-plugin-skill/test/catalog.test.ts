/**
 * 技能清单：**名字 + 一句话适用时机**，给模型看的那一份。
 *
 * 抠描述与列成一行那两半留在 core（`catalogOf` 是资产的通用形状，专家那一批也用它），
 * 本包只定下技能那一档的空表措辞。因此这里测的不是"markdown 怎么解析"——那是
 * core 的 `catalog.test.ts`——而是**接上了没有、以及空表说的是不是人话**。
 *
 * 空表那一条不是措辞洁癖：`56-skills.md` 那一节此时**照常渲染**，模型看到的是
 * 「先看下面这份清单」后面跟着一段东西。那段东西必须说得出"真的一个都没有"，
 * 否则模型只能猜自己是不是被截断了。
 */
import { describe, expect, it } from 'vitest';

import { skillCatalogOf } from '@/catalog';
import type { SkillSource } from '@/ports';

function source(rows: Readonly<Record<string, string>>): SkillSource {
  return {
    list: () => Promise.resolve(Object.keys(rows)),
    load: (name) => Promise.resolve(rows[name] ?? null),
  };
}

describe('技能清单', () => {
  it('列出名字**和**适用时机——只有名字模型只能靠猜', async () => {
    const text = await skillCatalogOf(
      source({
        research: '---\nname: research\ndescription: 把一个模糊问题查成结论。\n---\n正文',
        reviewing: '---\nname: reviewing\ndescription: 逐条对照验收标准。\n---\n正文',
      }),
    );

    expect(text).toContain('research');
    expect(text).toContain('把一个模糊问题查成结论。');
    expect(text).toContain('reviewing');
  });

  it('技能正文不进清单——那会让按名加载这套机制失去意义', async () => {
    const text = await skillCatalogOf(
      source({ research: '---\ndescription: 查。\n---\n二手来源之间互相印证' }),
    );

    expect(text).not.toContain('二手来源之间互相印证');
  });

  it('没有描述的那一份仍然列出名字——一条坏资产不该让整份清单塌掉', async () => {
    const text = await skillCatalogOf(source({ 手写的: '没有 frontmatter 的正文' }));

    expect(text).toContain('手写的');
  });

  it('一个都没有时说得出"真的没有"，而不是留一段空白', async () => {
    const text = await skillCatalogOf(source({}));

    expect(text.trim()).not.toBe('');
    expect(text).toContain('还没有登记');
  });
});
