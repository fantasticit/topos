import { expect, it, vi } from 'vitest';

import { CollabRequestError, createCollabClient } from '@/node/collab-client.js';
import { createCollabPageTools } from '@/tools/collab-page.js';

function clientOf(request: ReturnType<typeof vi.fn>) {
  return { request } as unknown as ReturnType<typeof createCollabClient>;
}

it('协作页面工具读取当前版本，提交时只在目标文件未变化时重试', async () => {
  let current = {
    id: 'p1',
    title: '页面',
    version: 2,
    files: { 'index.html': '<main>原文</main>' },
  };
  const request = vi.fn(
    async (
      _key: string,
      method: string,
      path: string,
      body?: { changes?: Record<string, string> },
    ) => {
      if (path.endsWith('/versions/1')) {
        return { ...current, version: 1 };
      }
      if (method === 'GET') {
        return current;
      }
      if (request.mock.calls.filter((call) => call[1] === 'POST').length === 1) {
        current = { ...current, version: 3 };
        throw new CollabRequestError(409, 'VERSION_CONFLICT', '版本冲突');
      }
      current = { ...current, version: 4, files: { ...current.files, ...body?.changes } };
      return current;
    },
  );
  const [read, edit] = createCollabPageTools('account', clientOf(request));
  expect((await read?.execute({ pageId: 'p1' }, {} as never))?.ok).toBe(true);
  const result = await edit?.execute(
    { pageId: 'p1', baseVersion: 1, contents: '<main>修改</main>' },
    {} as never,
  );
  expect(result?.ok).toBe(true);
  expect(current.files['index.html']).toBe('<main>修改</main>');
  expect(request.mock.calls.filter((call) => call[1] === 'POST')).toHaveLength(2);
});

it('目标文件已变化时，协作页面工具拒绝覆盖', async () => {
  const request = vi.fn(async (_key: string, _method: string, path: string) =>
    path.endsWith('/versions/1')
      ? { id: 'p1', version: 1, files: { 'index.html': '原文' } }
      : { id: 'p1', version: 2, files: { 'index.html': '他人修改' } },
  );
  const edit = createCollabPageTools('account', clientOf(request))[1];
  const result = await edit?.execute(
    { pageId: 'p1', baseVersion: 1, contents: '本地修改' },
    {} as never,
  );
  expect(result?.ok).toBe(false);
  expect(request).toHaveBeenCalledTimes(2);
});

it('协作页面工具可在当前版本新增同页脚本文件', async () => {
  let current = {
    id: 'p1',
    version: 1,
    title: '页面',
    files: { 'index.html': '<main>页面</main>' },
  };
  const request = vi.fn(
    async (
      _key: string,
      method: string,
      path: string,
      body?: { changes?: Record<string, string> },
    ) => {
      if (path.endsWith('/versions/1')) {
        return current;
      }
      if (method === 'POST') {
        current = { ...current, version: 2, files: { ...current.files, ...body?.changes } };
        return current;
      }
      return current;
    },
  );
  const edit = createCollabPageTools('account', clientOf(request))[1];
  const result = await edit?.execute(
    { pageId: 'p1', file: 'app.js', baseVersion: 1, contents: 'console.log(1)' },
    {} as never,
  );
  expect(result?.ok).toBe(true);
  expect(current.files).toHaveProperty('app.js', 'console.log(1)');
});
