import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';

import { CloudLibrary } from '../../../../src/surface/library/cloud/CloudLibrary.js';
import type { CloudFile } from '../../../../src/surface/library/cloud/cloud-types.js';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;

const items: CloudFile[] = [
  {
    id: 'folder-1',
    parentId: null,
    name: '产品资料',
    kind: 'folder',
    mediaType: null,
    size: 0,
    version: 0,
    favorite: false,
    createdAt: 1729000000000,
    updatedAt: 1729000000000,
  },
  {
    id: 'file-1',
    parentId: null,
    name: '项目简报.pdf',
    kind: 'file',
    mediaType: 'application/pdf',
    size: 2_456_000,
    version: 3,
    favorite: true,
    createdAt: 1729000000000,
    updatedAt: 1729100000000,
  },
  {
    id: 'file-2',
    parentId: null,
    name: '需求记录.md',
    kind: 'file',
    mediaType: 'text/markdown',
    size: 18_000,
    version: 1,
    favorite: false,
    createdAt: 1729000000000,
    updatedAt: 1729050000000,
  },
  {
    id: 'file-3',
    parentId: null,
    name: '2026 年跨部门长期计划与评审记录终稿修订版补充说明附件.md',
    kind: 'file',
    mediaType: 'text/markdown',
    size: 32_000,
    version: 1,
    favorite: false,
    createdAt: 1729000000000,
    updatedAt: 1729040000000,
  },
  {
    id: 'image-1',
    parentId: null,
    name: '封面.png',
    kind: 'file',
    mediaType: 'image/png',
    size: 68,
    version: 1,
    favorite: false,
    createdAt: 1729000000000,
    updatedAt: 1729040000000,
  },
];

const client = {
  async callControl(method: string, params?: Readonly<Record<string, unknown>>) {
    if (method === 'collab.status') {
      return { connected: true };
    }
    if (method === 'collab.files.list') {
      const result = params?.parentId === 'folder-1' ? [] : items;
      return { items: result, total: result.length, page: 1, pageSize: 50 };
    }
    if (method === 'collab.files.versions') {
      return [
        {
          version: 3,
          authorId: 'one',
          mediaType: 'application/pdf',
          size: 2_456_000,
          createdAt: 1729100000000,
        },
        {
          version: 2,
          authorId: 'one',
          mediaType: 'application/pdf',
          size: 2_000_000,
          createdAt: 1729050000000,
        },
        {
          version: 1,
          authorId: 'one',
          mediaType: 'application/pdf',
          size: 1_000_000,
          createdAt: 1729000000000,
        },
      ];
    }
    if (method === 'collab.files.content') {
      return {
        name: '封面.png',
        mediaType: 'image/png',
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9g9b8AAAAASUVORK5CYII=',
      };
    }
    return null;
  },
};

createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={antdTheme(scheme, 14)}>
    <main
      style={{
        height: '100vh',
        padding: 'var(--space-page-inline)',
        boxSizing: 'border-box',
        background: 'hsl(var(--background))',
        color: 'hsl(var(--foreground))',
      }}
    >
      <CloudLibrary client={client} onBack={() => undefined} />
    </main>
  </ConfigProvider>,
);
