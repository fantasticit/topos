import { expect, it, vi } from 'vitest';

import { createCollabClient } from '@/node/collab-client.js';
import { createCollabFileTools } from '@/tools/collab-file.js';

it('Agent 可检索、读取文字文件，并将修改写为新版本', async () => {
  const request = vi.fn(async (_key: string, method: string, path: string, body?: unknown) => {
    if (method === 'GET' && path.startsWith('/v1/files?')) {
      return { items: [{ id: 'f1', name: '说明.md', version: 1 }], total: 1 };
    }
    if (method === 'GET' && path === '/v1/files/f1/content') {
      return {
        id: 'f1',
        name: '说明.md',
        mediaType: 'text/markdown',
        version: 1,
        data: Buffer.from('原文').toString('base64'),
      };
    }
    if (method === 'POST') {
      expect(body).toMatchObject({ name: '说明.md', onConflict: 'replace' });
      return { id: 'f1', name: '说明.md', version: 2 };
    }
    throw new Error(`意外请求：${method} ${path}`);
  });
  const client = { request } as unknown as ReturnType<typeof createCollabClient>;
  const [search, read, write] = createCollabFileTools('account', client);
  expect((await search?.execute({ query: '说明' }, {} as never))?.output).toContain('说明.md');
  await search?.execute({ query: '说明', page: 2 }, {} as never);
  expect(request.mock.calls.some((call) => String(call[2]).includes('page=2'))).toBe(true);
  expect((await read?.execute({ id: 'f1' }, {} as never))?.output).toContain('原文');
  expect(
    (
      await write?.execute(
        { name: '说明.md', mediaType: 'text/markdown', contents: '新文', onConflict: 'replace' },
        {} as never,
      )
    )?.output,
  ).toContain('版本 2');
  expect(request).toHaveBeenCalledWith(
    'account',
    'POST',
    '/v1/files',
    expect.objectContaining({
      data: Buffer.from('新文').toString('base64'),
    }),
  );
});

it('Agent 读取二进制文件时不给模型注入原始字节', async () => {
  const client = {
    request: vi.fn(async () => ({
      id: 'f1',
      name: '设计.pdf',
      mediaType: 'application/pdf',
      version: 1,
      data: 'AAEC',
    })),
  } as unknown as ReturnType<typeof createCollabClient>;
  const read = createCollabFileTools('account', client)[1];
  const result = await read?.execute({ id: 'f1' }, {} as never);
  expect(result?.ok).toBe(false);
  expect(result?.output).not.toContain('AAEC');
});
