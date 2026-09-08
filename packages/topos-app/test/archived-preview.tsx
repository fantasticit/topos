import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { AppSettings } from '@/app/composition/AppSettings.js';
import { notifyArchived } from '@/features/archived/index.js';
import type { ArchivedTaskPage } from '@/features/archived/model/index.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-message.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
const state = params.get('state') ?? 'filled';
document.documentElement.dataset['scheme'] = scheme;

const day = 86_400_000;
const now = Date.UTC(2026, 8, 8, 2, 15);
const rows = [
  ['s1', 'w1', '移除 data-analysis 更新专家头像', 0],
  ['s2', 'w1', '更新并新增连接器 UX', 0.5],
  ['s3', 'w1', '为 Wiki 插件注册可视化界面并补齐缺省 SCHEMA 与领域无关跳闸用例', 2],
  ['s4', 'w1', '', 2.2],
  ['s5', 'w1', '构建 macOS 安装包并验证', 2.4],
  ['s6', 'w2', '调研微信连接器方案', 3],
] as const;

const page: ArchivedTaskPage = {
  tasks:
    state === 'empty'
      ? []
      : rows.map(([sessionId, workspaceId, title, ago]) => ({
          sessionId: `${sessionId}f3c1a2e`,
          workspaceId,
          ...(title === '' ? {} : { title }),
          archivedAt: now - ago * day,
          createdAt: now - (ago + 1) * day,
        })),
  unreadable: state === 'unreadable' ? ['w3'] : [],
};

const port = {
  list: async (workspaceId?: string) => ({
    tasks:
      workspaceId === undefined
        ? page.tasks
        : page.tasks.filter((one) => one.workspaceId === workspaceId),
    unreadable: page.unreadable,
  }),
  unarchive: async () => undefined,
  remove: async () => undefined,
  purge: async () => ({ deleted: 0, failed: 0 }),
};

// S5 的验收：归档提示条挂在 antd 的静态 message 上，两档主题各要看一眼。
if (state === 'toast') {
  setTimeout(() => {
    notifyArchived(() => undefined);
  }, 100);
}

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <AppSettings
      scheme={scheme}
      dispatch={() => undefined}
      archived={port}
      workspaceId="w1"
      workspaces={[
        { id: 'w1', name: 'topos' },
        { id: 'w2', name: 'design-system' },
        { id: 'w3', name: 'archive-2025' },
      ]}
    />
  </ConfigProvider>,
);
