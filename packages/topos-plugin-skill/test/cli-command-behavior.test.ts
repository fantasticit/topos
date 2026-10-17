import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { PluginCliCommandContext } from '@topos/plugin-node-api';

import { SKILL_NOT_WRITABLE_CODE, skillCliCommand } from '@/cli-command.js';
import { enabledWorkspaceSkillSource } from '@/runtime.js';
import { readSkillState } from '@/state.js';

import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function capture(): {
  readonly out: string[];
  readonly err: string[];
  readonly io: PluginCliCommandContext['io'];
} {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (text) => out.push(text), err: (text) => err.push(text) } };
}

function context(
  argv: readonly string[],
  io: PluginCliCommandContext['io'],
  workspaceId = 'w1',
): PluginCliCommandContext {
  if (fixture === undefined) {
    throw new Error('测试夹具尚未建立');
  }
  return {
    argv,
    io,
    env: {},
    runtime: fixture.runtime,
    userId: 'u1',
    workspaceId,
    now: () => 1,
    isProcessAlive: () => true,
  };
}

async function source(name: string, body = '正文\n'): Promise<string> {
  if (fixture === undefined) {
    throw new Error('测试夹具尚未建立');
  }
  const dir = path.join(fixture.home, 'source', name);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n\n${body}`, 'utf8');
  return dir;
}

describe('技能命令贡献', () => {
  it('安装、列出与移除均由同一份贡献执行', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const sink = capture();
    const dir = await source('review');

    expect(await skillCliCommand.execute(context(['add', dir], sink.io))).toBe(0);
    expect(await skillCliCommand.execute(context(['list'], sink.io))).toBe(0);
    expect(sink.out).toContain('review');
    expect(await skillCliCommand.execute(context(['remove', 'review'], sink.io))).toBe(0);
    expect(await skillCliCommand.execute(context(['remove', 'review'], sink.io))).toBe(2);
  });

  it('移除与控制面同一判据：别的工作区有同名工作区层技能时保留停用记录，否则清掉', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const sink = capture();
    const dir = await source('review');
    await skillCliCommand.execute(context(['add', dir], sink.io));
    await skillCliCommand.execute(context(['disable', 'review'], sink.io));
    const other = path.join(path.dirname(fixture.workspace.scope.dir), 'w2', 'skills', 'review');
    await mkdir(other, { recursive: true });
    await writeFile(path.join(other, 'SKILL.md'), '---\nname: review\n---\n\n正文', 'utf8');

    await skillCliCommand.execute(context(['remove', 'review'], sink.io));
    expect((await readSkillState(fixture.runtime.docs, 'u1')).disabled.has('review')).toBe(true);

    await skillCliCommand.execute(context(['add', dir], sink.io));
    await rm(path.dirname(other), { recursive: true });
    await skillCliCommand.execute(context(['remove', 'review'], sink.io));
    expect((await readSkillState(fixture.runtime.docs, 'u1')).disabled.has('review')).toBe(false);
  });

  it('安装落在用户级目录，切换工作区仍然可见', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const sink = capture();
    const dir = await source('portable');

    await skillCliCommand.execute(context(['add', dir], sink.io, 'w1'));
    sink.out.length = 0;
    await skillCliCommand.execute(context(['list'], sink.io, 'w2'));

    expect(sink.out).toContain('portable');
  });

  it('改名与显式覆盖沿用安装器语义', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const sink = capture();
    const dir = await source('review', '第一版\n');

    expect(await skillCliCommand.execute(context(['add', dir, '--as', '走查'], sink.io))).toBe(0);
    expect(await skillCliCommand.execute(context(['add', dir, '--as', '走查'], sink.io))).toBe(2);
    expect(
      await skillCliCommand.execute(context(['add', dir, '--as', '走查', '--force'], sink.io)),
    ).toBe(0);
  });

  it('用户级目录不可写时返回结构化留痕码', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const sink = capture();
    const dir = await source('blocked');
    const skillsDir = path.join(fixture.home, 'skills');
    await mkdir(skillsDir, { recursive: true });
    await chmod(skillsDir, 0o500);
    try {
      const code = await skillCliCommand.execute(context(['add', dir], sink.io));
      expect(code).toBe(2);
      expect(sink.err.join('\n')).toContain(SKILL_NOT_WRITABLE_CODE);
    } finally {
      await chmod(skillsDir, 0o700);
    }
  });
});

describe('技能命令的停用与启用', () => {
  it('disable 之后 list 给该技能带停用标记，下一轮物化的技能清单也不再含它；enable 复原', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const sink = capture();
    await skillCliCommand.execute(context(['add', await source('review')], sink.io));

    expect(await skillCliCommand.execute(context(['disable', 'review'], sink.io))).toBe(0);
    sink.out.length = 0;
    await skillCliCommand.execute(context(['list'], sink.io));
    expect(sink.out).not.toContain('review');
    expect(sink.out.filter((line) => line.startsWith('review'))).toHaveLength(1);
    expect((await readSkillState(fixture.runtime.docs, 'u1')).disabled.has('review')).toBe(true);
    expect(await (await enabledWorkspaceSkillSource(fixture.workspace)).list()).not.toContain(
      'review',
    );

    expect(await skillCliCommand.execute(context(['enable', 'review'], sink.io))).toBe(0);
    sink.out.length = 0;
    await skillCliCommand.execute(context(['list'], sink.io));
    expect(sink.out).toContain('review');
  });

  it('内置技能也能停用；停用不存在的技能以用法错误退出且不写状态', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const sink = capture();

    expect(await skillCliCommand.execute(context(['disable', 'humanizer'], sink.io))).toBe(0);
    expect(await skillCliCommand.execute(context(['disable', 'ghost'], sink.io))).toBe(2);

    expect([...(await readSkillState(fixture.runtime.docs, 'u1')).disabled]).toEqual(['humanizer']);
    expect(sink.err.length).toBeGreaterThan(0);
  });

  it('移除一个已停用的用户级技能后，停用记录一并清掉', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const sink = capture();
    await skillCliCommand.execute(context(['add', await source('review')], sink.io));
    await skillCliCommand.execute(context(['disable', 'review'], sink.io));

    await skillCliCommand.execute(context(['remove', 'review'], sink.io));

    expect((await readSkillState(fixture.runtime.docs, 'u1')).disabled.size).toBe(0);
  });
});
