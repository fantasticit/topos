import { describe, expect, it } from 'vitest';

import {
  capturePluginContributionGenerationSnapshot,
  createPluginContributionRegistry,
  createPluginExtensionSlotAccess,
  createScopeEpoch,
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
    expect(consumers.map((consumer) => [consumer.owner.id, consumer.value()])).toEqual([
      ['@fixture/first', value],
    ]);
    expect(Object.isFrozen(consumers)).toBe(true);
    expect(Object.isFrozen(consumers[0])).toBe(true);
    expect(access.consumers('fixture.missing')).toEqual([]);

    revoke();
    expect(() => consumers[0]?.value()).toThrowError(
      expect.objectContaining({ code: 'SCOPE_EXPIRED' }),
    );
    expect(access.consumers('fixture.providers')).toEqual([]);
  });

  it('快照记录不会让 process 槽租约跨过 live generation draining', async () => {
    const registry = createPluginContributionRegistry();
    registry.beginActivation(owner);
    registry.register(owner, 'provided-slot', 'fixture.providers', {
      cardinality: 'many',
      scope: 'process',
    });
    registry.register(first, 'consumed-slot', 'fixture.providers', { enabled: true });
    await registry.completeActivation(owner);
    const snapshot = capturePluginContributionGenerationSnapshot(
      registry,
      new Set([owner.id, first.id]),
    );
    const lease = createPluginExtensionSlotAccess(snapshot.registry)
      .consumers('fixture.providers')
      .at(0);

    const draining = registry.drain(first);

    expect(registry.generationState(first)).toBe('draining');
    expect(() => lease?.value()).toThrowError(expect.objectContaining({ code: 'SCOPE_EXPIRED' }));
    await draining;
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

  it('拒绝从父层向下引用子层槽，并按本轮启用集合过滤 owner 与 provider', () => {
    const registry = createPluginContributionRegistry();
    registry.register(owner, 'provided-slot', 'fixture.providers', {
      cardinality: 'many',
      scope: 'run',
    });
    registry.register(first, 'consumed-slot', 'fixture.providers', { name: 'first' });

    expect(() =>
      createPluginExtensionSlotAccess(registry, undefined, {
        kind: 'workspace',
        enabledPluginIds: new Set([owner.id, first.id]),
      }).consumers('fixture.providers'),
    ).toThrow(expect.objectContaining({ code: 'SLOT_SCOPE_MISMATCH' }));

    const runEpoch = createScopeEpoch('run', 'run-1').handle();
    const run = {
      assertActive: () => ({ ...runEpoch.assertActive(), kind: 'run' as const, plugin: first }),
      onInvalidate: (listener: () => void) => runEpoch.onInvalidate(listener),
    };
    const scopes = new Map([[first.id, new Map([['run', run]])]]);
    expect(
      createPluginExtensionSlotAccess(registry, scopes, {
        kind: 'run',
        enabledPluginIds: new Set([owner.id]),
      }).consumers('fixture.providers'),
    ).toEqual([]);
    expect(
      createPluginExtensionSlotAccess(registry, scopes, {
        kind: 'run',
        enabledPluginIds: new Set([first.id]),
      }).consumers('fixture.providers'),
    ).toEqual([]);
  });
});
