import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';
import { WikiPane } from '@topos/plugin-wiki/surface/ui/WikiPane.js';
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
const snapshot = buildWikiSnapshot([
  { path: 'gen/index.md', text: '# 知识库目录\n[[log]]' },
  { path: 'gen/log.md', text: '# 工作记录\n内容' },
  { path: 'raw/source.md', text: '# 一份包含较长标题的来源文档与工作说明\n内容' },
]);
const markdownOnly = new URLSearchParams(location.search).get('surface') === 'wiki-markdown';
const wikiOnly = markdownOnly || new URLSearchParams(location.search).get('surface') === 'wiki';
const readerSnapshot = markdownOnly
  ? buildWikiSnapshot([
      {
        path: 'raw/sample.md',
        text: '# 示例\n\n```ts\nconst first = 1;\nconst second = 2;\nconsole.log(first + second);\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |',
      },
    ])
  : buildWikiSnapshot([
      { path: 'gen/index.md', text: '# 目录\n[[../raw/source.txt|资料]]' },
      {
        path: 'raw/source.txt',
        text: '3.3 工具流水线\nexport function apply(ctx) {\n  ctx.register(tool)\n}\n\n'.repeat(
          70,
        ),
      },
    ]);
createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
    <main
      style={{
        ...(wikiOnly
          ? ({ height: '100dvh', overflow: 'hidden', boxSizing: 'border-box' } as const)
          : {}),
        padding: 24,
        background: 'hsl(var(--card))',
        color: 'hsl(var(--foreground))',
      }}
    >
      <output data-result />
      {new URLSearchParams(location.search).get('surface') === 'security' ? null : (
        <WikiPane
          workspaceId="one"
          workspaces={[{ id: 'one', name: '示例工作区' }]}
          onWorkspace={() => undefined}
          onCompose={() => undefined}
          port={{
            snapshot: wikiOnly ? readerSnapshot : snapshot,
            loading: false,
            error: undefined,
            refresh: () => undefined,
            remove: wikiOnly ? async (path) => record('wiki.delete', { path }) : undefined,
          }}
        />
      )}
      {wikiOnly ? null : <SecurityCenter port={port} sandboxMode="workspace-write" />}
    </main>
  </ConfigProvider>,
);
