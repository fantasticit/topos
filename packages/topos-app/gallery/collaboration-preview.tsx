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
        provider: 'claude-code',
        command: 'claude',
        version: '2.1.263',
      },
    },
  ],
  saveAgent: async () => undefined,
  removeAgent: async () => undefined,
  // 本机扫描的桩：**要有内容**，否则运行时那张表在预览里永远只有内置一条，
  // 而「按运行时创建 Agent」这件事恰恰要看那张表长什么样。
  discoverLocal: async () => [
    {
      provider: 'claude-code' as const,
      command: '/opt/homebrew/bin/claude',
      displayName: 'Claude Code',
      version: '2.1.266',
    },
    {
      provider: 'codex' as const,
      command: '/opt/homebrew/bin/codex',
      displayName: 'Codex',
      version: '0.5.3',
    },
  ],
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
          sessions={[
            {
              sessionId: 'launch-review',
              workspaceId: 'Topos',
              phase: 'needs-input',
              title: '登录模块开发与评审',
              preview: '等待确认代码评审结果',
              createdAt: Date.now() - 86_400_000,
              summon: { kind: 'team', id: 'delivery' },
            },
            {
              sessionId: 'runtime-boundary',
              workspaceId: 'Topos',
              phase: 'running',
              title: '运行时边界梳理',
              createdAt: Date.now(),
              summon: { kind: 'team', id: 'delivery' },
            },
          ]}
          onOpenSession={() => undefined}
          onSummonTask={() => undefined}
        />
      </main>
    </ConfigProvider>,
  );
}
