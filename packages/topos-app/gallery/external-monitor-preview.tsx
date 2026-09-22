/** 离线验收夹具：使用真实组件与明确的模拟数据，不连接宿主。 */
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { ExternalTasks } from '@/features/external-agent/ui/ExternalTasks.js';
import { ExternalTaskDetails } from '@/features/external-agent/ui/ExternalTaskDetails.js';
import { ExternalAgentCenter } from '@/features/external-agent/ui/ExternalAgentCenter.js';
import { AgentConversationSettings } from '@/features/external-agent/ui/AgentConversationSettings.js';
import { WorkspaceMonitor } from '@/features/external-agent/ui/WorkspaceMonitor.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/features/external-agent/model/types.js';
import { applyAppearance, DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';

const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
applyAppearance(document.documentElement, DEFAULT_APPEARANCE, scheme);
document.documentElement.dataset.scheme = scheme;
const now = Date.now();
const profile = {
  id: 'codex',
  name: 'Codex',
  provider: 'codex' as const,
  command: 'codex',
  enabled: true,
  model: '配置模型',
};
const measurement = {
  value: 42000,
  source: 'provider' as const,
  precision: 'reported' as const,
  at: now,
  instructionId: 'turn',
  generation: 2,
};
const task: ExternalTaskView = {
  id: 'one',
  ownerSessionId: 'review-session',
  sessionId: 'native',
  profile,
  task: '复核接口与行为测试',
  delivery: 'conversation',
  status: 'running',
  revision: 4,
  directory: { project: 'D:/Projects/project', cwd: 'D:/Projects/project' },
  queue: [{ id: 'next', text: '继续复核', at: now }],
  lastInstruction: { id: 'turn', text: '复核接口', at: now },
  observation: {
    version: 4,
    generation: 2,
    instructionId: 'turn',
    phase: 'running',
    health: 'connected',
    lastActivityAt: now,
    latestInput: measurement,
    capacity: { ...measurement, value: 128000 },
    sent: { bytes: 4108, characters: 2800 },
  },
  turns: [
    {
      id: 'turn',
      at: now,
      text: '复核接口',
      status: 'running',
      delivery: { status: 'accepted' },
      contextPacket: {
        mode: 'incremental',
        messageIds: ['10:0', '11:0'],
        completeIds: ['10:0'],
        omittedIds: ['1:0'],
        truncatedIds: ['11:0'],
      },
    },
  ],
  continuations: [
    {
      id: 'summary',
      at: now - 10000,
      status: 'fallback',
      sourceGeneration: 1,
      error: '摘要格式校验失败，已使用最近有效摘要与公开记录重建。',
    },
  ],
};
const tasks: readonly ExternalTaskView[] = [
  task,
  {
    ...task,
    id: 'two',
    status: 'completed',
    profile: {
      ...profile,
      id: 'claude',
      provider: 'claude',
      name: 'Claude Code · 接口一致性复核与迁移兼容性检查',
    },
    observation: {
      ...task.observation!,
      phase: 'completed',
      latestInput: { ...measurement, value: 28700 },
    },
    queue: [],
  },
  {
    ...task,
    id: 'three',
    status: 'failed',
    profile: { ...profile, id: 'gemini', name: 'Gemini CLI', provider: 'gemini' },
    observation: {
      version: 4,
      generation: 2,
      instructionId: 'turn',
      phase: 'failed',
      health: 'unknown',
      lastActivityAt: now,
    },
    deliveryBlocked: true,
    turns: task.turns!.map((turn) => ({
      ...turn,
      status: 'failed',
      delivery: { status: 'uncertain' },
    })),
  },
];
const port: ExternalAgentPort = {
  scopeId: 'workspace',
  connected: () => params.get('offline') !== 'true',
  async list() {
    return {
      profiles: tasks.map((row) => row.profile),
      checks: [],
      continuation: { enabled: true, warnRatio: 0.7, rotateRatio: 0.8, maxTurns: 12 },
      incrementalContext: true,
    };
  },
  async upsert() {},
  async remove() {},
  async check() {
    return { state: 'ready' };
  },
  async binding() {
    return null;
  },
  async tasks() {
    return tasks;
  },
  async logs() {
    return [];
  },
  async input() {
    return JSON.stringify(
      { history: [{ messageId: '10:0', text: '公开结论' }], instruction: '复核接口' },
      null,
      2,
    );
  },
  async diff() {
    return {
      fingerprint: '',
      targetHead: '',
      cleanTarget: true,
      patch: '',
      truncated: false,
      files: [],
    };
  },
  async merge() {
    return { conflict: false };
  },
  async cancel() {},
  async inspect(_, id) {
    return tasks.find((row) => row.id === id)!;
  },
  async pauseHandoffs() {},
  async pauseContinuation() {},
  async resumePending() {},
  async setContextPolicy() {},
  async setIncrementalContext() {},
  async monitor(request) {
    const state = params.get('state');
    if (state === 'error') {
      throw new Error('连接超时，请检查后台服务。');
    }
    const pendingPage = state === 'partial' && !request?.cursor;
    const rows = state === 'empty' || pendingPage ? [] : tasks;
    return {
      epoch: 'preview',
      version: 4,
      reset: true,
      total: state === 'empty' ? 0 : tasks.length,
      ...(pendingPage ? { nextCursor: 'next' } : {}),
      items: rows.map((row) => ({
        id: row.id,
        workspaceId: 'workspace',
        ownerSessionId: row.ownerSessionId,
        ownerTitle: '接口审查',
        profile: row.profile,
        title: row.task,
        status: row.status,
        revision: row.revision,
        updatedAt: now,
        queued: row.queue.length,
        needsAttention: row.deliveryBlocked === true,
        ...(row.observation ? { observation: row.observation } : {}),
        usage: { inputTokens: 265000, outputTokens: 12000, complete: false },
      })),
    };
  },
};
function Preview() {
  if (params.get('view') === 'policy') {
    return <AgentConversationSettings port={port} />;
  }
  if (params.get('view') === 'workspace') {
    return <WorkspaceMonitor port={port} onClose={() => {}} onOpen={() => {}} />;
  }
  if (params.get('view') === 'context') {
    return (
      <ExternalTaskDetails
        port={port}
        task={tasks[2]!}
        sessionId="review-session"
        initialTab="context"
        onClose={() => {}}
      />
    );
  }
  if (params.get('view') === 'settings') {
    return <ExternalAgentCenter port={port} />;
  }
  return (
    <>
      <h2>接口审查</h2>
      <p>实现验收 · 模拟数据</p>
      <p>三个外部 Agent 的公开结果保留在当前对话中。</p>
      <ExternalTasks port={port} tasks={tasks} sessionId="review-session" onOpen={() => {}} />
      <textarea
        aria-label="输入消息"
        placeholder="@ 选择执行者并输入下一条指令"
        style={{
          width: '100%',
          minHeight: 120,
          background: 'hsl(var(--card))',
          color: 'hsl(var(--foreground))',
          border: '1px solid hsl(var(--border))',
          borderRadius: 8,
          padding: 16,
        }}
      />
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme, 14, false)}>
    <main style={{ maxWidth: 1000, padding: 24, margin: '0 auto' }}>
      <Preview />
    </main>
  </ConfigProvider>,
);
