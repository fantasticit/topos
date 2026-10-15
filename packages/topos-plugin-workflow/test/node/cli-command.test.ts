import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PluginCliCommandContext } from '@topos/plugin-node-api';

import { parseWorkflowCommand, workflowCliCommand } from '@/node/cli-command.js';
import { WORKFLOW_FILE_NAME, workflowRootOf } from '@/node/source.js';

import { makeAgentFixture, type AgentFixture } from '../fixture/agent-fixture.js';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function sink(): {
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
    workspaceId: 'w1',
    now: () => 1,
    isProcessAlive: () => true,
  };
}

function template(description: string): string {
  return ['---', `description: ${description}`, '---', '', '## 一步 [必经]', '正文', ''].join('\n');
}

async function workflow(name: string, body: string): Promise<void> {
  if (fixture === undefined) {
    throw new Error('测试夹具尚未建立');
  }
  await fixture.runtime.docs.write(
    path.join(workflowRootOf(fixture.workspace.scope.dir), name, WORKFLOW_FILE_NAME),
    body,
  );
}

describe('流程命令语法归插件所有', () => {
  it('list 与 show 由插件解析，show 必须带流程名', () => {
    expect(parseWorkflowCommand(['list'])).toEqual({ input: { action: 'list' } });
    expect(parseWorkflowCommand(['show', 'review'])).toEqual({
      input: { action: 'show', name: 'review' },
    });
    expect(parseWorkflowCommand(['show'])).toHaveProperty('error');
  });

  it('缺动作、多余参数与未知动作均由插件拒绝', () => {
    expect(parseWorkflowCommand([])).toHaveProperty('error');
    expect(parseWorkflowCommand(['list', 'extra'])).toHaveProperty('error');
    expect(parseWorkflowCommand(['show', 'review', 'extra'])).toHaveProperty('error');
    expect(parseWorkflowCommand(['remove', 'review'])).toHaveProperty('error');
  });
});

describe('流程命令贡献', () => {
  it('list 同时列出好模板与坏模板，并只为坏模板给出诊断', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await workflow('review', template('走查'));
    await workflow(
      'broken',
      ['---', 'description: 损坏模板', 'whenToUsee: 拼错', '---', '', '## 一步'].join('\n'),
    );
    const captured = sink();

    const code = await workflowCliCommand.execute(context(['list'], captured.io));

    expect(code).toBe(0);
    expect(captured.out).toEqual(['broken', 'review']);
    expect(captured.err).toHaveLength(1);
    expect(captured.err[0]).toContain('broken');
    expect(captured.err[0]).toContain('whenToUsee');
  });

  it('show 原样交出坏模板，未知名称同时给出可选项', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const broken = '# 没有 frontmatter  \n\n';
    await workflow('broken', broken);
    const captured = sink();

    expect(await workflowCliCommand.execute(context(['show', 'broken'], captured.io))).toBe(0);
    expect(captured.out).toEqual(['# 没有 frontmatter  \n']);

    expect(await workflowCliCommand.execute(context(['show', 'missing'], captured.io))).toBe(2);
    expect(captured.err.at(-1)).toContain('broken');
  });

  it('show 在打开工作区前拒绝路径穿越，不向 DocStore 发起任何读取', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const read = vi.spyOn(fixture.runtime.docs, 'read');
    const captured = sink();

    const code = await workflowCliCommand.execute(context(['show', '../../secret'], captured.io));

    expect(code).toBe(2);
    expect(read).not.toHaveBeenCalled();
    expect(captured.out).toEqual([]);
  });
});
