import { describe, expect, it, vi } from 'vitest';

import { createPresentationRegistry, createUiExtensionRegistry } from '@/index.js';

describe('注册表观察者故障隔离', () => {
  it('坏订阅者不能中断激活或阻止其他观察者收到变化', async () => {
    const failure = new Error('观察者失败');
    const report = vi.fn();
    const seen = vi.fn();
    const registry = createUiExtensionRegistry({ onObserverError: report });
    registry.subscribe(() => {
      throw failure;
    });
    registry.subscribe(seen);
    const off = await registry.activate('alpha', (registrar) => {
      registrar.register('composer.action', {
        id: 'alpha:action',
        label: '操作',
        mount: () => undefined,
      });
    });
    expect(registry.list('composer.action')).toHaveLength(1);
    off();
    expect(registry.list('composer.action')).toEqual([]);
    expect(report).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledWith(failure);
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('呈现表使用同一隔离边界，报告者失败也不能丢失清理句柄', () => {
    const registry = createPresentationRegistry({
      onObserverError: () => {
        throw new Error('报告失败');
      },
    });
    registry.subscribe(() => {
      throw new Error('观察失败');
    });
    const off = registry.register('alpha', { processKinds: { alpha: { label: '过程' } } });
    expect(registry.processKind('alpha')?.owner).toBe('alpha');
    expect(off).not.toThrow();
    expect(registry.processKind('alpha')).toBeUndefined();
  });
});
