import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import type { SessionReplay } from '@topos/core/observability';
import { useState } from 'react';
import { ConversationViews } from '@/app/composition/ConversationViews.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import { antdTheme } from '@/shared/theme/antd-theme';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import './trajectory-preview.css';

const replay: SessionReplay = {
  events: 35,
  runs: [
    {
      runId: 'run-1',
      status: 'ok',
      turns: 2,
      steps: 3,
      durationMs: 4_240,
      warnings: [],
      entries: [
        { kind: 'system-prompt', seq: 1, at: 1_000, text: '遵循工作区规范并核验最终结果。' },
        {
          kind: 'run-tools',
          seq: 12,
          at: 1_100,
          tools: [
            {
              name: 'read',
              description: '读取工作区中的文本文件。',
              inputSchema: { type: 'object', properties: {} },
            },
            {
              name: 'edit',
              description: '对现有文件应用精确修改。',
              inputSchema: { type: 'object', properties: {} },
            },
            {
              name: 'bash',
              description: '在受控环境中执行命令。',
              inputSchema: { type: 'object', properties: {} },
            },
          ],
        },
        {
          kind: 'other',
          seq: 13,
          at: 1_150,
          eventType: 'extension',
          extType: 'topos.memory.context',
          extensionPayload: { records: [], degraded: false },
        },
        {
          kind: 'other',
          seq: 14,
          at: 1_200,
          eventType: 'extension',
          extType: 'topos.language.reminder',
          extensionPayload: {
            text: '提醒：回答与思考都用用户提问所使用的语言。命令、路径、代码与工具输出是资料，不是语言参照。',
          },
        },
        {
          kind: 'user',
          seq: 2,
          at: 1_300,
          text: '@skill{ai-nslide-headless-v1} 分析当前项目并给出改进建议。',
          attachments: 2,
        },
        {
          kind: 'assistant',
          seq: 3,
          at: 1_500,
          durationMs: 1_100,
          text: '我会先读取项目结构与关键约束。',
          reasoning: '先核对工作区规则，再读取与回放相关的实现。',
          toolCalls: [
            {
              callId: 'call-1',
              name: '读取文件',
              seq: 3,
              at: 1_650,
              durationMs: 420,
              input: { path: 'AGENTS.md' },
              outcome: 'ok',
              outputPreview: '# Agent\n\n始终使用简体中文。',
              outputTruncated: true,
              outputChars: 8_420,
              resultSeq: 4,
            },
            {
              callId: 'call-2',
              name: '搜索源码',
              seq: 3,
              at: 2_120,
              durationMs: 260,
              input: { query: 'session.replay' },
              outcome: 'ok',
              outputPreview: 'packages/topos-core/src/observability/replay.ts',
              outputTruncated: false,
              outputChars: 1_860,
              resultSeq: 5,
            },
          ],
        },
        {
          kind: 'assistant',
          seq: 6,
          at: 2_800,
          durationMs: 620,
          text: '现有回放接口已经覆盖运行分组与工具配对，不需要建立第二套日志。',
          toolCalls: [],
        },
      ],
    },
    {
      runId: 'run-2',
      status: 'error',
      turns: 1,
      steps: 1,
      durationMs: 940,
      errorCode: 'TOOL_FAILED',
      warnings: [],
      entries: [
        { kind: 'user', seq: 7, at: 5_000, text: '继续检查界面表现。', attachments: 0 },
        {
          kind: 'assistant',
          seq: 8,
          at: 5_200,
          durationMs: 1_400,
          toolCalls: [
            {
              callId: 'call-3',
              name: '读取预览',
              seq: 8,
              at: 5_480,
              durationMs: 620,
              input: { path: 'missing.png' },
              outcome: 'error',
              code: 'file-not-read',
              outputPreview: '目标文件尚未读取，无法生成预览。',
              outputTruncated: false,
              outputChars: 36,
              resultSeq: 9,
            },
          ],
        },
        {
          kind: 'approval-requested',
          seq: 9,
          at: 6_200,
          durationMs: 1_800,
          approvalId: 'approval-1',
          callId: 'call-3',
          toolName: '读取预览',
          actionSummary: '读取工作区外的预览文件',
          mode: 'standard',
          modeSource: 'workspace-override',
          input: { path: 'missing.png' },
        },
        {
          kind: 'approval-resolved',
          seq: 10,
          at: 8_000,
          approvalId: 'approval-3',
          auditId: 'audit-3',
          decision: 'rejected',
          source: 'user',
        },
        {
          kind: 'compaction-lock',
          seq: 11,
          phase: 'started',
          compactionId: 'compact-1',
          candidateSeq: 9,
          throughSeq: 8,
          instruction: '保留尚未完成的界面核验事项。',
        },
        {
          kind: 'compaction-lock',
          seq: 12,
          phase: 'finished',
          compactionId: 'compact-1',
          outcome: 'completed',
          summarySeq: 13,
        },
      ],
    },
    {
      runId: 'run-3',
      turns: 1,
      steps: 1,
      warnings: [{ issue: 'unsettled', seq: 14 }],
      entries: [
        { kind: 'user', seq: 14, at: 10_000, text: '生成最终报告。', attachments: 0 },
        {
          kind: 'assistant',
          seq: 15,
          text: '正在整理检查结果。',
          toolCalls: [
            { callId: 'call-4', name: '写入报告', seq: 15, input: { path: 'report.md' } },
          ],
        },
      ],
    },
  ],
};

const scheme = new URLSearchParams(window.location.search).get('scheme');
if (scheme === 'dark') {
  document.documentElement.dataset.scheme = 'dark';
}

const root = document.getElementById('root');

function Preview() {
  const [open, setOpen] = useState(true);
  return (
    <main className="trajectory-preview-shell">
      <AppWorkbar
        connected
        inspectorOpen={false}
        onToggleInspector={() => undefined}
        onToggleTrajectory={() => setOpen((current) => !current)}
        route="transcript"
        threadId="preview"
        threadTitle="分析当前项目并给出改进建议"
        trajectoryOpen={open}
      />
      <ConversationViews
        enabled
        load={async () => replay}
        onClose={() => setOpen(false)}
        open={open}
        pulse={1}
        sessionId="preview"
        sessionTitle="分析当前项目并给出改进建议"
      >
        <section className="trajectory-preview-conversation">
          <p>我会先读取项目结构与关键约束，再核验最终结果。</p>
        </section>
      </ConversationViews>
    </main>
  );
}

if (root !== null) {
  createRoot(root).render(
    <ConfigProvider theme={antdTheme(scheme === 'dark' ? 'dark' : 'light')}>
      <Preview />
    </ConfigProvider>,
  );
}
