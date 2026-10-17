import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { CloudMoveDialog } from '@/surface/library/cloud/CloudFilePanels.js';
import type { CloudFile } from '@/surface/library/cloud/cloud-types.js';

afterEach(cleanup);

const FILE: CloudFile = {
  id: 'file-1',
  parentId: null,
  name: '文档.txt',
  kind: 'file',
  mediaType: 'text/plain',
  size: 1,
  version: 1,
  favorite: false,
  createdAt: 1,
  updatedAt: 1,
};

it('切入子目录时立即移除上一级的候选文件夹', async () => {
  const a: CloudFile = { ...FILE, id: 'a', name: '目录 A', kind: 'folder', version: 0 };
  const b: CloudFile = { ...FILE, id: 'b', name: '目录 B', kind: 'folder', version: 0 };
  const client = {
    async callControl(method: string, params?: Readonly<Record<string, unknown>>) {
      if (method === 'collab.files.list') {
        if (params?.parentId === 'a') {
          return new Promise(() => undefined);
        }
        return { items: [a, b], total: 2, page: 1, pageSize: 100 };
      }
      return null;
    },
  };
  render(
    <CloudMoveDialog
      client={client}
      file={FILE}
      onCancel={() => undefined}
      onMoved={() => undefined}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: '目录 A' }));
  expect(screen.queryByRole('button', { name: '目录 B' })).toBeNull();
});

it('目录读取失败后可以在弹层内重试', async () => {
  const folder: CloudFile = { ...FILE, id: 'folder-1', name: '可选目录', kind: 'folder' };
  let attempts = 0;
  const client = {
    async callControl(method: string) {
      if (method === 'collab.files.list') {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('目录读取失败，请重试。');
        }
        return { items: [folder], total: 1, page: 1, pageSize: 100 };
      }
      return null;
    },
  };
  render(
    <CloudMoveDialog
      client={client}
      file={FILE}
      onCancel={() => undefined}
      onMoved={() => undefined}
    />,
  );
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: /重\s*试/u }));
  await screen.findByRole('button', { name: '可选目录' });
  expect(attempts).toBe(2);
});
