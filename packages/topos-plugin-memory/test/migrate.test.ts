import { describe, expect, it } from 'vitest';

import { migrate } from '@/migrate.js';

describe('旧记忆模型绑定迁移', () => {
  it('由插件为两个旧档案声明用途', () => {
    expect(
      migrate({
        sources: {
          'legacy-model-bindings': {
            '/models/bindings/topos.memory:embedding': 'embed',
            '/models/bindings/topos.memory:organizer': 'organize',
            '/models/profiles': [{ id: 'embed' }, { id: 'organize' }],
          },
        },
      }).writes,
    ).toEqual([
      {
        target: {
          locator: 'doc:config.json',
          selector: '/models/migrationClaims/embed/topos.memory:embedding',
        },
        value: {
          purpose: 'embedding',
          inputModalities: ['text'],
          outputModalities: ['text'],
        },
      },
      {
        target: {
          locator: 'doc:config.json',
          selector: '/models/migrationClaims/organize/topos.memory:organizer',
        },
        value: {
          purpose: 'chat',
          inputModalities: ['text'],
          outputModalities: ['text'],
        },
      },
    ]);
  });

  it('绑定缺失、档案缺失或已是新版档案时不写入 claim', () => {
    expect(migrate({ sources: { 'legacy-model-bindings': {} } }).writes).toEqual([]);
    expect(
      migrate({
        sources: {
          'legacy-model-bindings': {
            '/models/bindings/topos.memory:embedding': 'missing',
            '/models/profiles': [],
          },
        },
      }).writes,
    ).toEqual([]);
    expect(
      migrate({
        sources: {
          'legacy-model-bindings': {
            '/models/bindings/topos.memory:organizer': 'modern',
            '/models/profiles': [{ id: 'modern', purpose: 'chat' }],
          },
        },
      }).writes,
    ).toEqual([]);
  });
});

describe('旧记忆候选设置迁移', () => {
  it('仅在 owner 设置缺失时认领旧值', () => {
    expect(
      migrate({
        sources: {
          'legacy-memory-settings': { '/memoryProposals': true },
          'memory-owner-settings': {},
        },
      }).writes,
    ).toContainEqual({
      target: {
        locator: 'doc:plugin-settings/memory.json',
        selector: '',
      },
      value: { version: 1, proposalFormation: true },
    });
    expect(
      migrate({
        sources: {
          'legacy-memory-settings': { '/memoryProposals': true },
          'memory-owner-settings': {},
        },
      }).cleanup,
    ).toEqual([{ sourceId: 'legacy-memory-settings', selector: '/memoryProposals' }]);
  });

  it('合法 owner 设置优先于旧值', () => {
    const plan = migrate({
      sources: {
        'legacy-memory-settings': { '/memoryProposals': true },
        'memory-owner-settings': {
          '': { version: 1, proposalFormation: false },
        },
      },
    });
    expect(plan.writes).not.toContainEqual(
      expect.objectContaining({
        target: expect.objectContaining({
          locator: 'doc:plugin-settings/memory.json',
        }),
      }),
    );
    expect(plan.cleanup).toEqual([
      { sourceId: 'legacy-memory-settings', selector: '/memoryProposals' },
    ]);
  });

  it('非法 owner 设置由合法旧值重建后才 cleanup', () => {
    const plan = migrate({
      sources: {
        'legacy-memory-settings': { '/memoryProposals': true },
        'memory-owner-settings': {
          '': { version: 1, proposalFormation: 'broken' },
        },
      },
    });

    expect(plan.writes).toContainEqual({
      target: { locator: 'doc:plugin-settings/memory.json', selector: '' },
      value: { version: 1, proposalFormation: true },
    });
    expect(plan.cleanup).toEqual([
      { sourceId: 'legacy-memory-settings', selector: '/memoryProposals' },
    ]);
  });

  it('owner 与旧值均不可恢复时保留旧 selector', () => {
    const plan = migrate({
      sources: {
        'legacy-memory-settings': { '/memoryProposals': 'broken' },
        'memory-owner-settings': {
          '': { version: 1, proposalFormation: 'broken' },
        },
      },
    });

    expect(plan.writes).not.toContainEqual(
      expect.objectContaining({
        target: expect.objectContaining({ locator: 'doc:plugin-settings/memory.json' }),
      }),
    );
    expect(plan.cleanup).toEqual([]);
  });

  it('计划把创建私有目标与 cleanup 交给通用协调器，不伪造旧配置兼容层', () => {
    const plan = migrate({
      sources: {
        'legacy-memory-settings': { '/memoryProposals': false },
        'memory-owner-settings': {},
      },
    });

    expect(plan.writes).toContainEqual({
      target: { locator: 'doc:plugin-settings/memory.json', selector: '' },
      value: { version: 1, proposalFormation: false },
    });
    expect(plan.writes).not.toContainEqual(
      expect.objectContaining({
        target: expect.objectContaining({ locator: 'doc:config.json' }),
        value: expect.objectContaining({ proposalFormation: expect.anything() }),
      }),
    );
    expect(plan.cleanup).toEqual([
      { sourceId: 'legacy-memory-settings', selector: '/memoryProposals' },
    ]);
  });
});
