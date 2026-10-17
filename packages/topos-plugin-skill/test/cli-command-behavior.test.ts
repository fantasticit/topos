import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { PluginCliCommandContext } from '@topos/plugin-node-api';

import { openWorkspaceContext } from '@topos/core';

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
  workspace?: PluginCliCommandContext['workspace'],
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
    ...(workspace === undefined ? {} : { workspace }),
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

  /** 经端口注入的工作区清单：`visible` 是平台 list() 的结果，`hidden` 只能 contextOf。 */
  async function portWith(visible: readonly string[], hidden: readonly string[] = []) {
    const opened = new Map<string, Awaited<ReturnType<typeof openWorkspaceContext>>>();
    for (const id of [...visible, ...hidden]) {
      opened.set(
        id,
        await openWorkspaceContext(fixture!.runtime, { userId: 'u1', workspaceId: id }),
      );
    }
    const reader = {
      list: async () => visible.map((id) => ({ id, name: id })),
      rootOf: async (id: string) => opened.get(id)!.scope.root,
      contextOf: async (id: string) => opened.get(id)!,
    };
    const plant = async (id: string) => {
      const dir = path.join(opened.get(id)!.scope.dir, 'skills', 'review');
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'SKILL.md'), '---\nname: review\n---\n\n正文', 'utf8');
    };
    return { reader, plant };
  }

  async function disabledAfterRemove(
    visible: readonly string[],
    plantIn: readonly string[],
    hidden: readonly string[] = [],
  ): Promise<boolean> {
    fixture = await makeAgentFixture({ attempts: [] });
    const sink = capture();
    const dir = await source('review');
    const { reader, plant } = await portWith(visible, hidden);
    await skillCliCommand.execute(context(['add', dir], sink.io));
    await skillCliCommand.execute(context(['disable', 'review'], sink.io));
    for (const id of plantIn) {
      await plant(id);
    }
    await skillCliCommand.execute(context(['remove', 'review'], sink.io, 'w1', reader));
    return (await readSkillState(fixture.runtime.docs, 'u1')).disabled.has('review');
  }

  it('移除与控制面同一判据：别的可见工作区有同名工作区层技能时保留停用记录', async () => {
    expect(await disabledAfterRemove(['w1', 'w2'], ['w2'])).toBe(true);
  });

  it('移除：所有可见工作区都没有同名技能时清掉停用记录', async () => {
    expect(await disabledAfterRemove(['w1', 'w2'], [])).toBe(false);
  });

  it('移除：宿主没有给工作区端口时无法证明没有残留，保留停用记录', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const sink = capture();
    await skillCliCommand.execute(context(['add', await source('review')], sink.io));
    await skillCliCommand.execute(context(['disable', 'review'], sink.io));

    await skillCliCommand.execute(context(['remove', 'review'], sink.io));

    expect((await readSkillState(fixture.runtime.docs, 'u1')).disabled.has('review')).toBe(true);
  });

  it('移除：隐藏工作区里的同名技能不算残留', async () => {
    expect(await disabledAfterRemove(['w1'], ['w3'], ['w3'])).toBe(false);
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
    const skillsDir = fixture.runtime.layout.user('u1').dataDir('skills');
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

    const only = fixture.workspace;
    const reader = {
      list: async () => [{ id: 'w1', name: 'w1' }],
      rootOf: async () => only.scope.root,
      contextOf: async () => only,
    };

    await skillCliCommand.execute(context(['remove', 'review'], sink.io, 'w1', reader));

    expect((await readSkillState(fixture.runtime.docs, 'u1')).disabled.size).toBe(0);
  });
});
