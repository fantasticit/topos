import { expect, it } from 'vitest';
import { createLibraryService } from '@/surface/library/data/library-service.js';

it('来源读取失败不能伪装成空文件清单', async () => {
  const failure = new Error('读取失败');
  const service = createLibraryService({
    call: async () => ({}),
    callControl: async () => {
      throw failure;
    },
  });
  await expect(service.search('')).rejects.toBe(failure);
});
