/**
 * tasks 5.7：`Skill` 未知技能名返回**可见错误**且循环继续。
 *
 * 「循环继续」在本阶段（还没有循环）能被证明的形态只有一个：
 * 未知名走的是**返回值**通道而不是异常通道，且工具本身此后依然可用。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { SkillSource } from '@/ports';
import { createSkillTool } from '@/tool';

import { makeFixture, type Fixture } from './support/tools';

let fixture: Fixture;

const skills: SkillSource = {
  list: () => Promise.resolve(['review', 'release']),
  load: (name: string) =>
    Promise.resolve(name === 'review' ? '# 评审\n逐条对照验收标准。\n' : null),
};

beforeEach(() => {
  fixture = makeFixture('skill');
});

afterEach(() => {
  fixture.cleanup();
});

describe('Skill', () => {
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
    expect(result.code).toBe('unknown-skill');
    expect(result.output).toContain('nope');
    expect(result.output).toContain('review');
    expect(result.output).toContain('release');
  });

  it('未知技能名走返回值而不是异常，工具此后照常可用', async () => {
    const tool = createSkillTool({ skills });

    const rejected = await tool.execute({ name: 'nope' }, fixture.ctx);
    const next = await tool.execute({ name: 'review' }, fixture.ctx);

    expect(rejected.code).toBe('unknown-skill');
    expect(next.ok).toBe(true);
  });

  it('技能源没有任何技能时也给出可读说明', async () => {
    const tool = createSkillTool({
      skills: { list: () => Promise.resolve([]), load: () => Promise.resolve(null) },
    });

    const result = await tool.execute({ name: 'review' }, fixture.ctx);

    expect(result.code).toBe('unknown-skill');
    expect(result.output).toContain('没有已登记的技能');
  });

  it('name 缺失或非字符串判为非法入参', async () => {
    const tool = createSkillTool({ skills });

    expect((await tool.execute({}, fixture.ctx)).code).toBe('invalid-input');
    expect((await tool.execute({ name: 7 }, fixture.ctx)).code).toBe('invalid-input');
  });
});
