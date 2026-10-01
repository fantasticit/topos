import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { SecurityCenter } from '@/features/security/ui/SecurityCenter';
import type { SecurityPort } from '@/features/security/model/security-port';
import { antdTheme } from '@/shared/theme/antd-theme';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/tokens.css';
import '@/shared/ui/markdown.css';
import 'antd/dist/reset.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
const settings = {
  mode: 'standard' as const,
  modeSource: 'user-default' as const,
  allowHighRiskPersistentGrants: false,
  auditRetentionDays: 90,
};
function record(action: string, value: unknown) {
  document.querySelector('[data-result]')!.textContent = JSON.stringify({ action, value });
}
const port: SecurityPort = {
  loadOverview: async () => ({
    settings,
    userSettings: settings,
    counts: { allow: 0, deny: 0, external: 0 },
    recentBlocked: [],
  }),
  loadRules: async () => [],
  loadAudit: async (query) => {
    record('query', query);
    return {
      items: [
        {
          id: 'execution',
          at: Date.now(),
          type: 'execution.resolved',
          toolName: 'render_document',
          actionSummary: 'render_document 执行完成',
          execution: { status: 'failed' },
        },
        {
          id: 'approval',
          at: Date.now(),
          type: 'approval.resolved',
          toolName: 'render_document',
          actionSummary: 'render_document 审批完成',
          decision: 'approved',
          targetSummary: JSON.stringify({
            kind: 'exact-call',
            toolId: 'render_document',
            inputHash: 'f'.repeat(64),
          }),
          targetMatcher: {
            kind: 'exact-call',
            toolId: 'render_document',
            inputHash: 'f'.repeat(64),
          },
        },
        {
          id: 'request',
          at: Date.now(),
          type: 'approval.requested',
          actionSummary: '一条包含较长操作说明的审计事实'.repeat(6),
          targetSummary: `/workspace/${'nested-directory/'.repeat(16)}report.md`,
        },
      ],
      total: 3,
      page: 1,
      pageSize: 50,
    };
  },
  setMode: async () => settings,
  setHighRisk: async () => settings,
  setRuleEnabled: async () => undefined,
  removeRule: async () => undefined,
  saveRule: async () => undefined,
  exportAudit: async () => '',
  revealExports: async () => undefined,
  previewPurge: async (from, to) => {
    record('preview', { from, to });
    return { from, to, records: 3 };
  },
  purge: async (...args) => record('purge', args),
};
createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
    <main
      style={{
        padding: 24,
        background: 'hsl(var(--card))',
        color: 'hsl(var(--foreground))',
      }}
    >
      <output data-result />
      <SecurityCenter port={port} sandboxMode="workspace-write" />
    </main>
  </ConfigProvider>,
);
