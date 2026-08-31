import { describe, expect, it, vi } from 'vitest';
import { referenceLookups } from '@/ui-reference.js';
import { createUiServices } from '@/ui-services.js';
import { appUiExtensions } from '@/ui-extensions.js';

describe('公开引用与导航', () => {
  it('公开标签由命名空间查找，不读取领域payload，空标签不会遮挡有效数据', () => {
    const lookup = referenceLookups([
      { references: [{ namespace: 'record', key: 'one', label: '' }] },
      { references: [{ namespace: 'record', key: 'one', label: 'resolved' }] },
      { references: [{ namespace: 'other', key: 'one', label: 'isolated' }] },
    ]);
    expect(lookup.record?.('one')).toBe('resolved');
    expect(lookup.other?.('one')).toBe('isolated');
    expect(lookup.record?.('missing')).toBeUndefined();
  });
  it('引用打开使用目标来源的owner代理，不把调用者的control权限带过去', async () => {
    const call = vi.fn(async () => undefined);
    const off = appUiExtensions.register('target', 'mention.source', {
      id: 'target:source',
      key: 'fixture-reference',
      label: 'fixture',
      mount: () => undefined,
      open: async (item, context) => {
        await context.services.control?.call(`${context.owner}.read`, { id: item.id });
      },
    });
    const services = createUiServices({ call } as never, () => undefined)('caller');
    await services.navigation?.openReference?.('fixture-reference', {
      id: 'one',
      label: 'resource',
    });
    expect(call).toHaveBeenCalledWith('target.read', { id: 'one' });
    off();
    await expect(
      services.navigation?.openReference?.('fixture-reference', { id: 'one', label: 'resource' }),
    ).rejects.toThrow();
  });
});
