import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { PluginCliCommandContext } from '@topos/plugin-node-api';

import { SKILL_NOT_WRITABLE_CODE, skillCliCommand } from '@/cli-command.js';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture.js';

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
