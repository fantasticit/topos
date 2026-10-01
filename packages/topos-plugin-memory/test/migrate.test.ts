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
