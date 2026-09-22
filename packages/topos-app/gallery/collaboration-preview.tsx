import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';
import { CollaborationPane } from '@topos/plugin-team/surface/CollaborationPane.js';
import type { CollaborationService } from '@topos/plugin-team/surface/model.js';

import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const service: CollaborationService = {
  listAgents: async () => [
    {
      id: 'local-claude-code',
      displayName: 'Claude Code',
      description: '负责实现、重构与测试',
      instructions: '完成后报告验证结果。',
      expert: 'developer',
      tools: ['Read', 'Glob', 'Grep', 'Bash'],
      writable: true,
      runtime: {
        kind: 'local-cli',
        provider: 'claude',
        command: 'claude',
        version: '2.1.263',
      },
    },
  ],
  saveAgent: async () => undefined,
  removeAgent: async () => undefined,
  probeRemote: async () => ({ name: 'Remote', endpoint: 'https://127.0.0.1/a2a' }),
  saveTeam: async () => undefined,
  readTeam: async (_, name) => ({
    name,
    displayName: name,
    description: '协作目标',
    charter: '协作目标',
    leader: 'topos-coordinator',
    members: [],
  }),
  removeTeam: async () => undefined,
};

const query = new URLSearchParams(window.location.search);
const teamEnabled = query.get('team') !== 'off';
const externalEnabled = query.get('external') !== 'off';
const scheme = query.get('scheme') === 'light' ? 'light' : 'dark';
document.documentElement.dataset.scheme = scheme;
const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <ConfigProvider theme={antdTheme(scheme)}>
      <main style={{ minHeight: '100vh', padding: 28, background: 'hsl(var(--background))' }}>
        <CollaborationPane
          service={service}
          teamEnabled={teamEnabled}
          externalEnabled={externalEnabled}
          externalAgents={<p>在这台设备上管理 Agent 运行时。</p>}
          workspaceId="Topos"
          /*
           * 运行时那张表的桩：**要有内容**，否则「按运行时创建 Agent」在预览里永远只
           * 看得到内置一条，而那件事恰恰要看那张表长什么样。真实数据由宿主从
           * 「Agent 运行时」那一档读来（`topos-agent-runtime` D3）。
           */
          runtimes={[
            {
              id: 'claude',
              name: 'Claude Code',
              provider: 'claude',
              command: '/opt/homebrew/bin/claude',
            },
            {
              id: 'codex',
              name: 'Codex',
              provider: 'codex',
              command: '/opt/homebrew/bin/codex',
              model: 'gpt-6-astra',
            },
          ]}
          experts={[
            { id: 'reviewer', displayName: 'Codex 评审', description: '检查边界与回归风险' },
            { id: 'qa', displayName: '测试 Agent', description: '验证行为与覆盖范围' },
          ]}
          teams={[
            {
              id: 'delivery',
              displayName: '产品交付小队',
              description: '从实现到复核的完整交付',
              members: ['Claude Code', 'Codex', '测试 Agent'],
            },
          ]}
          onSummonTask={() => undefined}
        />
      </main>
    </ConfigProvider>,
  );
}
