/**
 * 安全中心「审批规则」页的离线夹具：**只喂假数据，不连宿主、不落盘**。
 *
 * 建它是因为这一页此前没有预览入口，而 UX-23 在这里加了一张新建规则表——
 * 亮暗与窄窗口的实机检查得有个地方做。
 */
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { SecurityCenter } from '@/features/security/ui/SecurityCenter.js';
import type { SecurityPort } from '@/features/security/model/security-port.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const settings = {
  mode: 'standard' as const,
  modeSource: 'user-default' as const,
  // 打开它，好让新建规则那张表在预览里出现——这一页要看的正是它。
  allowHighRiskPersistentGrants: true,
  auditRetentionDays: 90,
};

const port: SecurityPort = {
  workspaceId: 'w1',
  loadOverview: async () => ({
    settings,
    userSettings: settings,
    counts: { allow: 2, deny: 1, external: 0 },
    recentBlocked: [],
  }),
  loadRules: async () => [
    {
      id: 'rule-tool',
      effect: 'allow',
      scope: 'workspace',
      matcher: { kind: 'tool', toolId: 'Bash', sandboxMode: 'workspace-write' },
      enabled: true,
      createdAt: '2026-09-09T00:00:00.000Z',
      matchCount: 12,
    },
    {
      id: 'rule-pattern',
      effect: 'allow',
      scope: 'workspace',
      matcher: {
        kind: 'command-pattern',
        shell: 'bash',
        cwd: '/workspace',
        sandboxMode: 'workspace-write',
        patterns: ['git status *'],
      },
      enabled: true,
      createdAt: '2026-09-08T00:00:00.000Z',
      matchCount: 3,
    },
  ],
  loadAudit: async () => ({ items: [], total: 0, page: 1, pageSize: 50 }),
  setMode: async () => settings,
  setHighRisk: async () => settings,
  setRuleEnabled: async () => undefined,
  removeRule: async () => undefined,
  saveRule: async () => undefined,
  exportAudit: async () => '[]',
  revealExports: async () => undefined,
  previewPurge: async () => ({ from: '2026-09-01', to: '2026-09-09', records: 0 }),
  purge: async () => undefined,
};

// 桌面壳的缺省是暗色；夹具不设这一位的话，看到的会是与产品不同的一套底色。
document.documentElement.dataset.theme = 'dark';

createRoot(document.querySelector('#root')!).render(
  <ConfigProvider theme={antdTheme('dark')}>
    <SecurityCenter port={port} sandboxMode="workspace-write" />
  </ConfigProvider>,
);
