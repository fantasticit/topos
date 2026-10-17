import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { CloudLibrary } from '@/surface/library/cloud/CloudLibrary.js';
import type { CloudFile } from '@/surface/library/cloud/cloud-types.js';

afterEach(cleanup);

const FOLDER: CloudFile = {
  id: 'folder-1',
  parentId: null,
  name: '产品资料',
  kind: 'folder',
  mediaType: null,
  size: 0,
  version: 0,
  favorite: false,
  createdAt: 1,
  updatedAt: 1,
};
const FILE: CloudFile = {
  id: 'file-1',
  parentId: null,
  name: '简报.txt',
  kind: 'file',
  mediaType: 'text/plain',
  size: 2,
  version: 2,
  favorite: false,
  createdAt: 1,
  updatedAt: 2,
};

it('云端资料按账号列出文件，进入目录后能返回根目录', async () => {
  const calls: Array<{ method: string; params: Readonly<Record<string, unknown>> | undefined }> =
    [];
  const client = {
    async callControl(method: string, params?: Readonly<Record<string, unknown>>) {
      calls.push({ method, params });
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.files.list') {
        return {
          items: params?.parentId === 'folder-1' ? [] : [FOLDER, FILE],
          total: params?.parentId === 'folder-1' ? 0 : 2,
          page: 1,
          pageSize: 50,
        };
      }
      return null;
    },
  };
  render(<CloudLibrary client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '产品资料' }));
  await waitFor(() =>
    expect(calls).toContainEqual({
      method: 'collab.files.list',
      params: expect.objectContaining({ parentId: 'folder-1' }),
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: '全部文件' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '产品资料' })).toBeTruthy());
});

it('从全局搜索打开异层文件夹时按真实父目录重建面包屑', async () => {
  const another = { ...FOLDER, id: 'folder-2', name: '市场资料' };
  const target = { ...FOLDER, id: 'folder-3', parentId: 'folder-2', name: '季度报告' };
  const client = {
    async callControl(method: string, params?: Readonly<Record<string, unknown>>) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.files.read') {
        return another;
      }
      if (method === 'collab.files.list') {
        let items: CloudFile[] = [FOLDER, another];
        if (params?.query === '季度') {
          items = [target];
        } else if (params?.parentId) {
          items = [];
        }
        return { items, total: items.length, page: 1, pageSize: 50 };
      }
      return null;
    },
  };
  render(<CloudLibrary client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '产品资料' }));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索云端资料' }), {
    target: { value: '季度' },
  });
  fireEvent.click(await screen.findByRole('button', { name: '季度报告' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '市场资料' })).toBeTruthy());
  expect(screen.queryByRole('button', { name: '产品资料' })).toBeNull();
});

it('全局搜索后通过面包屑返回根目录会清除搜索条件', async () => {
  const calls: Array<Readonly<Record<string, unknown>> | undefined> = [];
  const client = {
    async callControl(method: string, params?: Readonly<Record<string, unknown>>) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.files.list') {
        calls.push(params);
        const items = params?.query === '季度' ? [FILE] : [FOLDER, FILE];
        return { items, total: items.length, page: 1, pageSize: 50 };
      }
      return null;
    },
  };
  render(<CloudLibrary client={client} onBack={() => undefined} />);
  await screen.findByRole('button', { name: '产品资料' });
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索云端资料' }), {
    target: { value: '季度' },
  });
  await waitFor(() => expect(calls.at(-1)?.query).toBe('季度'));
  fireEvent.click(screen.getByRole('button', { name: '全部文件' }));
  await waitFor(() => expect(calls.at(-1)?.query).toBe(''));
});

it('切换目录读取失败时隐藏上一目录的文件操作', async () => {
  const client = {
    async callControl(method: string, params?: Readonly<Record<string, unknown>>) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.files.list') {
        if (params?.parentId === 'folder-1') {
          throw new Error('读取目录失败，请重试。');
        }
        return { items: [FOLDER, FILE], total: 2, page: 1, pageSize: 50 };
      }
      return null;
    },
  };
  render(<CloudLibrary client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '产品资料' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: '简报.txt的操作' })).toBeNull();
});

it('回存成功后的刷新信号重新读取云端列表', async () => {
  let uploaded = false;
  let listCalls = 0;
  const client = {
    async callControl(method: string) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.files.list') {
        listCalls += 1;
        const items = uploaded ? [FILE] : [];
        return { items, total: items.length, page: 1, pageSize: 50 };
      }
      return null;
    },
  };
  const { rerender } = render(
    <CloudLibrary client={client} onBack={() => undefined} refreshKey={0} />,
  );
  await screen.findByText('当前文件夹暂无资料。您可以上传文件或新建文件夹。');
  uploaded = true;
  rerender(<CloudLibrary client={client} onBack={() => undefined} refreshKey={1} />);
  await screen.findByRole('button', { name: '简报.txt的操作' });
  expect(listCalls).toBe(2);
});

it('父目录读取迟到时不覆盖用户返回全部文件的导航', async () => {
  const parent = { ...FOLDER, id: 'folder-parent', name: '市场资料' };
  const target = { ...FOLDER, id: 'folder-child', parentId: parent.id, name: '季度报告' };
  let resolveParent: ((value: CloudFile) => void) | undefined;
  const client = {
    async callControl(method: string, params?: Readonly<Record<string, unknown>>) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.files.read') {
        return new Promise<CloudFile>((resolve) => {
          resolveParent = resolve;
        });
      }
      if (method === 'collab.files.list') {
        const items = params?.query === '季度' ? [target] : [parent];
        return { items, total: items.length, page: 1, pageSize: 50 };
      }
      return null;
    },
  };
  render(<CloudLibrary client={client} onBack={() => undefined} />);
  await screen.findByRole('button', { name: '市场资料' });
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索云端资料' }), {
    target: { value: '季度' },
  });
  fireEvent.click(await screen.findByRole('button', { name: '季度报告' }));
  await waitFor(() => expect(resolveParent).toBeDefined());
  fireEvent.click(screen.getByRole('button', { name: '全部文件' }));
  await act(async () => resolveParent?.(parent));
  await screen.findByRole('button', { name: '市场资料' });
  expect(screen.queryByRole('button', { name: '季度报告' })).toBeNull();
});

it('选择版本记录后读取历史，恢复旧版会请求追加新版本', async () => {
  const calls: Array<{ method: string; params: unknown }> = [];
  const client = {
    async callControl(method: string, params?: unknown) {
      calls.push({ method, params });
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.files.list') {
        return { items: [FILE], total: 1, page: 1, pageSize: 50 };
      }
      if (method === 'collab.files.versions') {
        return [
          { version: 2, authorId: 'owner', mediaType: 'text/plain', size: 2, createdAt: 2 },
          { version: 1, authorId: 'owner', mediaType: 'text/plain', size: 2, createdAt: 1 },
        ];
      }
      return null;
    },
  };
  render(<CloudLibrary client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '简报.txt的操作' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '版本记录' }));
  await waitFor(() =>
    expect(calls.some((call) => call.method === 'collab.files.versions')).toBe(true),
  );
  fireEvent.click(await screen.findByRole('button', { name: '恢复为新版本' }));
  const confirmation = await screen.findByRole('dialog');
  fireEvent.click(within(confirmation).getByRole('button', { name: '恢复为新版本' }));
  await waitFor(() =>
    expect(calls).toContainEqual({
      method: 'collab.files.restore',
      params: { id: 'file-1', version: 1 },
    }),
  );
});

it('上传遇到同名文件时等待用户选择，再按选择保留两个文件', async () => {
  const uploads: Array<Record<string, unknown>> = [];
  const client = {
    async callControl(method: string, params?: Readonly<Record<string, unknown>>) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.files.list') {
        return { items: [], total: 0, page: 1, pageSize: 50 };
      }
      if (method === 'collab.files.upload') {
        uploads.push({ ...params });
        if (params?.onConflict === 'error') {
          throw new Error('目标文件夹已有同名项目。');
        }
        return FILE;
      }
      return null;
    },
  };
  render(<CloudLibrary client={client} onBack={() => undefined} />);
  await screen.findByRole('button', { name: '上传文件' });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  expect(input).not.toBeNull();
  fireEvent.change(input!, {
    target: { files: [new File(['hi'], '简报.txt', { type: 'text/plain' })] },
  });
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: '继续上传' }));
  await waitFor(() =>
    expect(uploads).toMatchObject([
      { name: '简报.txt', data: 'aGk=', onConflict: 'error' },
      { name: '简报.txt', data: 'aGk=', onConflict: 'keepBoth' },
    ]),
  );
});

it('会话失效后返回登录入口', async () => {
  let statusCalls = 0;
  const client = {
    async callControl(method: string) {
      if (method === 'collab.status') {
        statusCalls += 1;
        return { connected: statusCalls === 1 };
      }
      if (method === 'collab.files.list') {
        throw new Error('会话已过期。');
      }
      return null;
    },
  };
  render(<CloudLibrary client={client} onBack={() => undefined} />);
  await screen.findByRole('heading', { name: '连接协作服务' });
  expect(statusCalls).toBe(2);
});

it('操作时会话失效也返回登录入口', async () => {
  let connected = true;
  const client = {
    async callControl(method: string) {
      if (method === 'collab.status') {
        return { connected };
      }
      if (method === 'collab.files.list') {
        return { items: [FILE], total: 1, page: 1, pageSize: 50 };
      }
      if (method === 'collab.files.update') {
        connected = false;
        throw new Error('会话已过期。');
      }
      return null;
    },
  };
  render(<CloudLibrary client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '简报.txt的操作' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '收藏' }));
  await screen.findByRole('heading', { name: '连接协作服务' });
});
