import { describe, expect, it, vi } from 'vitest';

import { outboundAttachments, outboundFileRefs } from '@/outbound-files.js';

describe('外发附件策略', () => {
  it('限制文件引用数量与格式', () => {
    expect(outboundFileRefs(undefined)).toEqual([]);
    expect(outboundFileRefs(['reports/result.pdf'])).toEqual(['reports/result.pdf']);
    expect(outboundFileRefs([''])).toBeUndefined();
    expect(
      outboundFileRefs(Array.from({ length: 11 }, (_, index) => `file-${String(index)}`)),
    ).toBe(undefined);
  });

  it('识别媒体类型、写入对象库并保留文件名', async () => {
    const store = vi.fn(async () => ({ locator: 'blob:image', bytes: 3 }));
    const attachments = await outboundAttachments(
      {
        resolveFile: async (_workspaceId, ref) => `/workspace/${ref}`,
        statFile: async () => ({ file: true, bytes: 3 }),
        readFile: async () => Uint8Array.from([1, 2, 3]),
        storeBlob: store,
      },
      'workspace',
      ['images/result.PNG'],
      ['image'],
    );

    expect(attachments).toEqual([
      { locator: 'blob:image', bytes: 3, mediaType: 'image/png', name: 'result.PNG' },
    ]);
    expect(store).toHaveBeenCalledWith(Uint8Array.from([1, 2, 3]));
  });

  it('拒绝超限、非普通文件和提供方不支持的媒体类型', async () => {
    const base = {
      resolveFile: async () => '/workspace/result.pdf',
      readFile: async () => new Uint8Array(),
      storeBlob: async () => ({ locator: 'blob:file', bytes: 0 }),
    };
    await expect(
      outboundAttachments(
        { ...base, statFile: async () => ({ file: true, bytes: 100 * 1024 * 1024 + 1 }) },
        'workspace',
        ['result.pdf'],
        ['file'],
      ),
    ).rejects.toThrow('不超过 100 MB');
    await expect(
      outboundAttachments(
        { ...base, statFile: async () => ({ file: false, bytes: 0 }) },
        'workspace',
        ['result.pdf'],
        ['file'],
      ),
    ).rejects.toThrow('普通文件');
    await expect(
      outboundAttachments(
        { ...base, statFile: async () => ({ file: true, bytes: 1 }) },
        'workspace',
        ['result.pdf'],
        ['image'],
      ),
    ).rejects.toThrow('不支持发送该类型');
  });
});
