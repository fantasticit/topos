import { describe, expect, it } from 'vitest';
import { SurfaceTransferRegistry } from '@/native/surface-transfer.js';

describe('跨窗口内容租约', () => {
  it('只有目标窗口能确认交接，同一内容始终只有一个编辑归属', () => {
    const source = {},
      target = {};
    const registry = new SurfaceTransferRegistry((owner, id) => {
      if ((id === 'source' && owner !== source) || (id === 'target' && owner !== target)) {
        throw new Error('归属不符');
      }
    });
    const lease = registry.register(source, 'source', 'content-a');
    const moving = registry.begin(source, 'content-a', 'source', 'target', lease.generation);
    expect(registry.pending(target, 'target')).toEqual([
      { token: moving.token, surfaceRef: 'content-a' },
    ]);
    expect(registry.pending(source, 'source')).toEqual([]);
    expect(() => registry.pending(source, 'target')).toThrow();
    expect(() => registry.accept(source, moving.token)).toThrow();
    const accepted = registry.accept(target, moving.token);
    expect(registry.pending(target, 'target')).toEqual([]);
    expect(accepted.windowId).toBe('target');
    expect(registry.read().leases).toHaveLength(1);
    expect(() =>
      registry.begin(source, 'content-a', 'source', 'target', lease.generation),
    ).toThrow();
  });
});
