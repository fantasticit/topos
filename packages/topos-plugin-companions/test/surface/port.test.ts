import { describe, expect, it, vi } from 'vitest';
import { createPort } from '@/surface/port.js';
describe('模型目录适配', () => {
  it('不可用配置不进入选择器，保留旧宿主未标记的有效条目', async () => {
    const call = vi.fn(async () => ({
      items: [
        { id: 'ready', displayName: '可用项', available: true },
        { id: 'missing', displayName: '不可用项', available: false },
        { id: 'legacy', displayName: '旧条目' },
      ],
    }));
    const port = createPort({ call, callControl: vi.fn() }, 'w1');
    expect((await port.models()).map((one) => one.value)).toEqual(['ready', 'legacy']);
    expect(call).toHaveBeenCalledWith('catalog.read', { kind: 'models' });
  });
});
