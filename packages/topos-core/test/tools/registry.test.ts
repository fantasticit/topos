/**
 * tasks 5.9：默认工具列表**不含子代理类入口**。
 *
 * 子代理属于后续阶段（本 change 明确不实现）。这条断言的意义不在「现在没写」，
 * 而在「将来有人顺手加进来时会变红」——子代理入口会把审批、边界与预算的语义
 * 整个复制一份到一个新的执行面上，那必须是一次显式的设计决定。
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_TOOL_NAMES, createDefaultTools, type SkillSource } from '@/tools';

import { makeFixture, recordingSandbox, scriptedRunner } from './support';

const skills: SkillSource = {
  list: () => Promise.resolve([]),
  load: () => Promise.resolve(null),
};

function tools() {
  return createDefaultTools({
    requiredEnforcement: 'full',
    runner: scriptedRunner().runner,
    sandbox: recordingSandbox(),
    searchRunner: scriptedRunner().runner,
    skills,
  });
}

describe('默认工具列表', () => {
  it('就是这七个，顺序固定', () => {
    expect([...DEFAULT_TOOL_NAMES]).toEqual([
      'Skill',
      'Read',
      'Write',
      'Edit',
      'Glob',
      'Grep',
      'Bash',
    ]);
  });

  it('装配出来的工具与名单逐一对应', () => {
    expect(tools().map((tool) => tool.name)).toEqual([...DEFAULT_TOOL_NAMES]);
  });

  it('不含任何子代理类入口', () => {
    const names = tools().map((tool) => tool.name.toLowerCase());
    const subagentish = names.filter((name) =>
      /task|agent|subagent|dispatch|spawn|delegate/.test(name),
    );

    expect(subagentish).toEqual([]);
  });

  it('本阶段也不含提问工具——它只在宿主提供应答通道时注册', () => {
    expect(tools().map((tool) => tool.name)).not.toContain('AskUser');
  });

  it('每个工具都自带模式，模型侧不必另找一份参数说明', () => {
    const missing = tools().filter(
      (tool) => tool.description === '' || Object.keys(tool.inputSchema.properties).length === 0,
    );

    expect(missing.map((tool) => tool.name)).toEqual([]);
  });

  it('工具名不重复——重名会让模型的调用落到谁头上变成运气', () => {
    const names = tools().map((tool) => tool.name);

    expect(new Set(names).size).toBe(names.length);
  });

  it('可选配置逐项传下去：shell / env / 超时 / 查找命令都到得了各自的工具', async () => {
    const runner = scriptedRunner();
    const searchRunner = scriptedRunner({ exitCode: 1 });
    const built = createDefaultTools({
      env: { PATH: '/usr/bin' },
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
      searchCommands: {
        glob: ({ pattern }) => ['/usr/bin/custom-glob', pattern],
        grep: ({ pattern }) => ['/usr/bin/custom-grep', pattern],
      },
      searchRunner: searchRunner.runner,
      shell: ['/bin/sh', '-c'],
      skills,
      timeoutMs: 4_242,
    });
    const context = makeFixture('registry-options');

    try {
      const byName = new Map(built.map((tool) => [tool.name, tool]));
      await byName.get('Bash')?.execute({ command: 'true' }, context.ctx);
      await byName.get('Grep')?.execute({ pattern: 'x' }, context.ctx);

      expect(runner.requests[0]?.argv).toContain('/bin/sh');
      expect(runner.requests[0]?.env).toEqual({ PATH: '/usr/bin' });
      expect(runner.requests[0]?.timeoutMs).toBe(4_242);
      expect(searchRunner.requests[0]?.argv[0]).toBe('/usr/bin/custom-grep');
    } finally {
      context.cleanup();
    }
  });
});
