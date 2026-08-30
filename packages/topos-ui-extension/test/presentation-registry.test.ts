import { describe, expect, it } from 'vitest';

import { createPresentationRegistry } from '@/index.js';

describe('插件呈现清单', () => {
  it('动态工具名按插件自己的有限模式呈现，后缀分隔符不丢失', () => {
    const registry = createPresentationRegistry();
    const off = registry.register('alpha', {
      toolPatterns: [
        {
          prefix: 'external__',
          separator: '__',
          labelPrefix: 'External',
          tone: 'blue',
          icon: 'plug',
          output: 'markdown',
        },
      ],
    });
    expect(registry.tool('external__server__tool__part')?.label).toBe(
      'External · server · tool__part',
    );
    expect(registry.tool('external__server__tool')?.owner).toBe('alpha');
    expect(registry.tool('external____tool')).toBeUndefined();
    expect(registry.tool('external__server__')).toBeUndefined();
    expect(registry.tool('external__server')).toBeUndefined();
    off();
    expect(registry.tool('external__server__tool')).toBeUndefined();
  });

  it('模式冲突原子拒绝，精确工具声明优先于模式', () => {
    const registry = createPresentationRegistry();
    const pattern = {
      prefix: 'external__',
      separator: '__',
      labelPrefix: 'External',
      tone: 'blue',
      icon: 'plug',
      output: 'plain' as const,
    };
    registry.register('alpha', { toolPatterns: [pattern] });
    expect(() =>
      registry.register('beta', {
        processKinds: { beta: { label: '过程' } },
        toolPatterns: [pattern],
      }),
    ).toThrow();
    expect(registry.processKind('beta')).toBeUndefined();
    registry.register('gamma', {
      tools: {
        external__server__tool: { label: 'Exact', tone: 'blue', icon: 'plug', output: 'plain' },
      },
    });
    expect(registry.tool('external__server__tool')?.owner).toBe('gamma');
    expect(() =>
      registry.register('beta', { toolPatterns: [{ ...pattern, prefix: '' }] }),
    ).toThrow();
  });

  it('失败注册不撤销同 owner 先前的有效批次', () => {
    const registry = createPresentationRegistry();
    const tool = { label: '操作', tone: 'blue', icon: 'plug', output: 'plain' as const };
    registry.register('alpha', { tools: { first: tool } });
    registry.register('beta', { assignees: { occupied: { label: '执行者', tone: 'blue' } } });
    expect(() =>
      registry.register('alpha', {
        tools: { second: tool },
        assignees: { occupied: { label: '执行者', tone: 'blue' } },
      }),
    ).toThrow();
    expect(registry.tool('first')?.owner).toBe('alpha');
    expect(registry.tool('second')).toBeUndefined();
    expect(registry.assignee('occupied')?.owner).toBe('beta');
  });

  it('批次 disposer 只撤销自己，不删除同 owner 后续注册', () => {
    const registry = createPresentationRegistry();
    const tool = { label: '操作', tone: 'blue', icon: 'plug', output: 'plain' as const };
    const off = registry.register('alpha', { tools: { first: tool } });
    registry.register('alpha', { tools: { second: tool } });
    off();
    off();
    expect(registry.tool('first')).toBeUndefined();
    expect(registry.tool('second')?.owner).toBe('alpha');
    registry.disposeOwner('alpha');
    expect(registry.tool('second')).toBeUndefined();
  });

  it('按 owner 成批登记工具、执行者与过程种类，并逐项查询', () => {
    const registry = createPresentationRegistry();
    registry.register('alpha', {
      tools: {
        alpha_run: {
          label: '运行 Alpha',
          tone: 'violet',
          icon: 'plug',
          output: 'plain',
        },
      },
      assignees: {
        'alpha.worker': { label: 'Alpha 执行者', tone: 'violet' },
      },
      processKinds: {
        alpha: { label: 'Alpha 过程', tone: 'violet', icon: 'plug' },
      },
    });

    expect(registry.tool('alpha_run')?.owner).toBe('alpha');
    expect(registry.assignee('alpha.worker')?.owner).toBe('alpha');
    expect(registry.processKind('alpha')?.owner).toBe('alpha');
  });

  it('拒绝覆盖别人的呈现键，移除 owner 后全部退回未知', () => {
    const registry = createPresentationRegistry();
    registry.register('alpha', {
      tools: {
        alpha_run: { label: 'Alpha', tone: 'blue', icon: 'plug', output: 'markdown' },
      },
    });
    expect(() =>
      registry.register('beta', {
        tools: {
          alpha_run: { label: 'Beta', tone: 'blue', icon: 'plug', output: 'markdown' },
        },
      }),
    ).toThrow(/alpha_run/);

    registry.disposeOwner('alpha');
    expect(registry.tool('alpha_run')).toBeUndefined();
  });
});
