import { describe, expect, it } from 'vitest';

import {
  createPluginContributionRegistry,
  createPluginExtensionSlotAccess,
  materializePluginSlots,
} from '@/index.js';

const owner = { id: '@fixture/owner', version: '1.0.0', generation: 1 };
const first = { id: '@fixture/first', version: '1.0.0', generation: 1 };
const second = { id: '@fixture/second', version: '1.0.0', generation: 1 };

describe('plugin extension slots', () => {
  it('按槽聚合多个实现并保留贡献者身份', () => {
    const registry = createPluginContributionRegistry();
    const firstValue = { name: 'first' };
    const secondValue = { name: 'second' };
    registry.register(owner, 'provided-slot', 'fixture.providers', {
      cardinality: 'many',
      scope: 'process',
    });
    registry.register(second, 'consumed-slot', 'fixture.providers', secondValue);
    registry.register(first, 'consumed-slot', 'fixture.providers', firstValue);

    expect(materializePluginSlots(registry)).toEqual([
      {
        id: 'fixture.providers',
        owner,
        descriptor: { cardinality: 'many', scope: 'process' },
        consumers: [
          { plugin: first, value: firstValue },
          { plugin: second, value: secondValue },
        ],
      },
    ]);
  });

  it('贡献撤销后下一次投影立即消失', () => {
    const registry = createPluginContributionRegistry();
    registry.register(owner, 'provided-slot', 'fixture.providers', {
      cardinality: 'many',
      scope: 'process',
    });
    const revoke = registry.register(first, 'consumed-slot', 'fixture.providers', {});

    expect(materializePluginSlots(registry)[0]?.consumers).toHaveLength(1);
    revoke();
    expect(materializePluginSlots(registry)[0]?.consumers).toEqual([]);
  });

  it('以只读平台资源暴露消费者值，并随注册表撤销同步更新', () => {
    const registry = createPluginContributionRegistry();
    const value = Object.freeze({ enabled: true });
    registry.register(owner, 'provided-slot', 'fixture.providers', {
      cardinality: 'many',
      scope: 'process',
    });
    const revoke = registry.register(first, 'consumed-slot', 'fixture.providers', value);
    const access = createPluginExtensionSlotAccess(registry);

    const consumers = access.consumers('fixture.providers');
    expect(consumers).toEqual([{ pluginId: '@fixture/first', value }]);
    expect(Object.isFrozen(consumers)).toBe(true);
    expect(Object.isFrozen(consumers[0])).toBe(true);
    expect(access.consumers('fixture.missing')).toEqual([]);

    revoke();
    expect(access.consumers('fixture.providers')).toEqual([]);
  });

  it('拒绝单实现槽出现多个消费者', () => {
    const registry = createPluginContributionRegistry();
    registry.register(owner, 'provided-slot', 'fixture.providers', {
      cardinality: 'one',
      scope: 'workspace',
    });
    registry.register(first, 'consumed-slot', 'fixture.providers', {});
    registry.register(second, 'consumed-slot', 'fixture.providers', {});

    expect(() => materializePluginSlots(registry)).toThrow(
      '扩展槽 fixture.providers 只允许一个实现，当前收到 2 个。',
    );
  });

  it('拒绝非法的提供槽描述符', () => {
    const registry = createPluginContributionRegistry();
    registry.register(owner, 'provided-slot', 'fixture.providers', {
      cardinality: 'several',
      scope: 'process',
    });

    expect(() => materializePluginSlots(registry)).toThrow(
      '插件 @fixture/owner 的扩展槽 fixture.providers 描述符无效。',
    );
  });
});
