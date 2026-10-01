import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import type { SessionReplay } from '@topos/core/observability';
import { TrajectoryPane } from '@topos/plugin-trajectory/surface/entry.js';
import { antdTheme } from '@/shared/theme/antd-theme';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import './trajectory-preview.css';

const replay: SessionReplay = {
  events: 28,
  runs: [
    {
      runId: 'run-1',
      status: 'ok',
      turns: 2,
      steps: 3,
      durationMs: 4_240,
      warnings: [],
      entries: [
        { kind: 'system-prompt', seq: 1, text: '遵循工作区规范并核验最终结果。' },
        { kind: 'user', seq: 2, text: '分析当前项目并给出改进建议。', attachments: 2 },
        {
          kind: 'assistant',
          seq: 3,
          text: '我会先读取项目结构与关键约束。',
          toolCalls: [
            {
              callId: 'call-1',
              name: '读取文件',
              seq: 3,
              input: { path: 'AGENTS.md' },
              outcome: 'ok',
              outputChars: 8_420,
              resultSeq: 4,
            },
            {
              callId: 'call-2',
              name: '搜索源码',
              seq: 3,
              input: { query: 'session.replay' },
              outcome: 'ok',
              outputChars: 1_860,
              resultSeq: 5,
            },
          ],
        },
        {
          kind: 'assistant',
          seq: 6,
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
        { kind: 'user', seq: 7, text: '继续检查界面表现。', attachments: 0 },
        {
          kind: 'assistant',
          seq: 8,
          toolCalls: [
            {
              callId: 'call-3',
              name: '读取预览',
              seq: 8,
              input: { path: 'missing.png' },
              outcome: 'error',
              code: 'file-not-read',
              outputChars: 36,
              resultSeq: 9,
            },
          ],
        },
      ],
    },
    {
      runId: 'run-3',
      turns: 1,
      steps: 1,
      warnings: [{ issue: 'unsettled', seq: 10 }],
      entries: [
        { kind: 'user', seq: 10, text: '生成最终报告。', attachments: 0 },
        {
          kind: 'assistant',
          seq: 11,
          text: '正在整理检查结果。',
          toolCalls: [
            { callId: 'call-4', name: '写入报告', seq: 11, input: { path: 'report.md' } },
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
if (root !== null) {
  createRoot(root).render(
    <ConfigProvider theme={antdTheme(scheme === 'dark' ? 'dark' : 'light')}>
      <main className="trajectory-preview-shell">
        <header className="trajectory-preview-tabs">
          <span>对话</span>
          <strong>轨迹</strong>
        </header>
        <TrajectoryPane active load={async () => replay} pulse={1} sessionId="preview" />
      </main>
    </ConfigProvider>,
  );
}
