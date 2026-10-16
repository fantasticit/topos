/**
 * tasks 5.7：`Skill` 未知技能名返回**可见错误**且循环继续。
 *
 * 「循环继续」在本阶段（还没有循环）能被证明的形态只有一个：
 * 未知名走的是**返回值**通道而不是异常通道，且工具本身此后依然可用。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { SkillSource } from '@/ports';
import { createSkillTool } from '@/tool';

import { makeToolContext, type ToolContextFixture } from '@topos/core/testing';

let fixture: ToolContextFixture;

const skills: SkillSource = {
  list: () => Promise.resolve(['review', 'release']),
  load: (name: string) =>
    Promise.resolve(name === 'review' ? '# 评审\n逐条对照验收标准。\n' : null),
};

beforeEach(() => {
  fixture = makeToolContext('skill');
});

afterEach(() => {
  fixture.cleanup();
});

describe('Skill', () => {
  it('工具自己声明冻结协议中的技能类别', () => {
    const tool = createSkillTool({ skills });
    expect(tool.kind).toBe('skill');
    expect(tool.uiPresentation).toEqual({ title: '装载技能', tone: 'rose', icon: 'puzzle' });
  });

  it('按名加载技能正文', async () => {
    const tool = createSkillTool({ skills });

    const result = await tool.execute({ name: 'review' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('逐条对照验收标准');
  });

  it('未知技能名返回可见错误，并列出可用的名字', async () => {
    const tool = createSkillTool({ skills });

    const result = await tool.execute({ name: 'nope' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('resource-not-found');
    expect(result.output).toContain('nope');
    expect(result.output).toContain('review');
    expect(result.output).toContain('release');
  });

  it('未知技能名走返回值而不是异常，工具此后照常可用', async () => {
    const tool = createSkillTool({ skills });

    const rejected = await tool.execute({ name: 'nope' }, fixture.ctx);
    const next = await tool.execute({ name: 'review' }, fixture.ctx);

    expect(rejected.code).toBe('resource-not-found');
    expect(next.ok).toBe(true);
  });

  it('技能源没有任何技能时也给出可读说明', async () => {
    const tool = createSkillTool({
      skills: { list: () => Promise.resolve([]), load: () => Promise.resolve(null) },
    });

    const result = await tool.execute({ name: 'review' }, fixture.ctx);

    expect(result.code).toBe('resource-not-found');
    expect(result.output).toContain('没有已登记的技能');
  });

  it('name 给了却不是非空字符串，判为非法入参', async () => {
    const tool = createSkillTool({ skills });

    expect((await tool.execute({ name: 7 }, fixture.ctx)).code).toBe('invalid-input');
    expect((await tool.execute({ name: '' }, fixture.ctx)).code).toBe('invalid-input');
  });
});

/**
 * **不给 `name` 即列清单**——这是「清单从系统提示词里撤掉」之后，模型发现技能的**唯一**入口。
 *
 * 撤清单省下的字节，如果换来的是"模型再也不知道有哪些技能"，那不是省钱，是把功能删了。
 * 因此这一组断言的判据不是"函数返回了什么"，是**模型不必先知道任何一个名字就能问出全部**。
 */
describe('Skill 的清单模式', () => {
  it('不给 name 时列出全部技能的名字与适用时机，而不是报一次非法入参', async () => {
    const tool = createSkillTool({
      skills: {
        list: () => Promise.resolve(['review', 'release']),
        load: (name: string) =>
          Promise.resolve(
            name === 'review'
              ? '---\ndescription: 逐条对照验收标准。\n---\n# 评审\n'
              : '---\ndescription: 走一遍发布检查单。\n---\n# 发布\n',
          ),
      },
    });

    const result = await tool.execute({}, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('review');
    expect(result.output).toContain('逐条对照验收标准');
    expect(result.output).toContain('release');
    expect(result.output).toContain('走一遍发布检查单');
  });

  /**
   * **清单里只有描述，没有正文。** 把正文一起吐回来，"匹配了再取"这一步就没有了，
   * 而那正是按名加载这套机制存在的理由——也正是这次把清单从提示词里撤掉要省的东西。
   */
  it('清单里不含技能正文', async () => {
    const tool = createSkillTool({ skills });

    const result = await tool.execute({}, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).not.toContain('逐条对照验收标准');
  });

  it('一份技能都没有时说的是状态本身，不是一段空白', async () => {
    const tool = createSkillTool({
      skills: { list: () => Promise.resolve([]), load: () => Promise.resolve(null) },
    });

    const result = await tool.execute({}, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('还没有登记任何技能');
  });

  /** 入参声明里 `name` 不再是必填——否则模型按 schema 根本不会发出这一次调用。 */
  it('name 在入参声明里是可选的', () => {
    const tool = createSkillTool({ skills });

    expect(tool.inputSchema.required ?? []).not.toContain('name');
  });
});
