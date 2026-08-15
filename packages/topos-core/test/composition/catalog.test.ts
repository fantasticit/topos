/**
 * **清单要真的到模型面前。**
 *
 * `28-skills.md` 一直在说"先看清单里的元数据（名字、适用时机），匹配了再用 Skill
 * 取正文"——而在此之前**根本没有清单**：`SkillSource.list()` 只给名字，`metadata`
 * 字段只参与缓存指纹（传输层不发它），`subagent_start` 的 `expert` 参数只写着
 * "专家名"。模型唯一能看到技能名的时机是**它已经拼错了一个名字之后**。
 *
 * 于是预制多少资产都是死的：模型不知道它们存在，也就永远不会去取。
 *
 * ## 为什么走提示词而不是工具描述
 *
 * 系统提示词有 `system.prompt` 事件逐字记录最终文本，「模型可见即已记录」在这条
 * 路径上天然成立；重放一次运行时，当时那份清单原样出现。
 */
import { describe, expect, it } from 'vitest';

import { catalogOf } from '@/composition';

const source = (rows: Readonly<Record<string, string>>) => ({
  load: async (name: string) => rows[name] ?? null,
  list: async () => Object.keys(rows),
});

describe('清单', () => {
  it('带上描述——只有名字的话模型只能靠猜', async () => {
    const text = await catalogOf(
      source({
        research: '---\nname: research\ndescription: 把一个模糊问题查清楚。\n---\n\n# 调研\n正文',
      }),
    );

    expect(text).toContain('research');
    expect(text).toContain('把一个模糊问题查清楚。');
    // 正文不进清单：清单是用来**决定取不取**的，把正文灌进去就没有"取"这一步了。
    expect(text).not.toContain('正文');
  });

  it('没有 frontmatter 的也要列出来——只是没有描述，不是不存在', async () => {
    const text = await catalogOf(source({ 老技能: '直接就是正文，没有 frontmatter' }));

    expect(text).toContain('老技能');
  });

  it('一个都没有时说清楚——空字符串会让提示词里留下一段没头没尾的空白', async () => {
    const text = await catalogOf(source({}));

    expect(text.trim()).not.toBe('');
  });

  it('读不出来的那一条不能让整份清单塌掉', async () => {
    const flaky = {
      load: async (name: string) =>
        name === '坏的' ? null : '---\nname: 好的\ndescription: 能用。\n---',
      list: async () => ['坏的', '好的'],
    };

    const text = await catalogOf(flaky);

    expect(text).toContain('好的');
    expect(text).toContain('坏的');
  });

  it('描述里的换行要压平——多行描述会把清单的行结构冲散', async () => {
    const text = await catalogOf(source({ x: '---\nname: x\ndescription: 第一行\n---\n' }));

    expect(text.split('\n').filter((line) => line.includes('x'))).toHaveLength(1);
  });
});
