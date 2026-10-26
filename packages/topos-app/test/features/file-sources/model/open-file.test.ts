import { describe, expect, it, vi } from 'vitest';

import { openFileTarget } from '@/features/file-sources/model/open-file.js';

const target = {
  ref: { owner: 'source', id: 'file-1' },
  name: 'report.fixture',
};

describe('打开文件', () => {
  it('读取异常交给调用方处理，不解释成文件状态', async () => {
    const explain = vi.fn(async () => ({
      id: 'file-1',
      kind: 'available' as const,
      text: '可用',
    }));
    const cause = new Error('private/internal/path');
    await expect(
      openFileTarget(
        target,
        { read: async () => Promise.reject(cause), explain },
        vi.fn(),
        vi.fn(),
      ),
    ).rejects.toBe(cause);
    expect(explain).not.toHaveBeenCalled();
  });
});
