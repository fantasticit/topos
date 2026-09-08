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
      runtime: {
        kind: 'local-cli',
        provider: 'claude-code',
        command: 'claude',
        version: '2.1.263',
      },
    },
  ],
  saveAgent: async () => undefined,
  discoverLocal: async () => [],
  probeRemote: async () => ({ name: 'Remote', endpoint: 'https://127.0.0.1/a2a' }),
  saveTeam: async () => undefined,
};

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <ConfigProvider theme={antdTheme('dark')}>
      <main style={{ minHeight: '100vh', padding: 28, background: 'hsl(var(--background))' }}>
        <CollaborationPane
          service={service}
          workspaceId="Topos"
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
