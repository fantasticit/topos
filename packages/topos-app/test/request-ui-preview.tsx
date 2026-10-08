import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import '@/shared/theme/antd-button.css';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { useState } from 'react';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { RequestInteractionProvider } from '@/features/conversation/ui/requests/RequestInteractionProvider.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { answeredPartsOf } from '@/features/conversation/model/requests/pending-request.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/ui/markdown.css';
import 'antd/dist/reset.css';
import type { PendingRequest } from '@/platform/host/contracts/pending-request.js';
import type { RequestFrame } from '@topos/core/protocol';
const params = new URLSearchParams(location.search);
const scheme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const command = params.has('long')
  ? Array.from(
      { length: 20 },
      () => `python scripts/build_report.py --source ${'material'.repeat(50)}`,
    ).join('\n')
  : 'python scripts/build_report.py --source 通稿.md';
let pending: PendingRequest =
  params.get('view') === 'approval'
    ? {
        id: 'request',
        request: {
          type: 'permission',
          toolName: 'exec',
          command,
          violation: {
            kind: 'command.exact',
            command,
            cwd: '/workspace/reports',
            shell: 'bash',
            sandboxMode: 'workspace-write',
          },
          candidates: [
            { id: 'once', action: 'allow', scope: 'call' },
            { id: 'deny', action: 'deny', scope: 'call' },
            {
              id: 'session',
              action: 'allow',
              scope: 'session',
              matcher: {
                kind: 'command',
                shell: 'bash',
                cwd: '/workspace/reports',
                sandboxMode: 'workspace-write',
                commandHash: 'a'.repeat(64),
              },
            },
          ],
        },
      }
    : {
        id: 'request',
        request: {
          type: 'input',
          prompt: `是否发送这条消息？\n\n收件人：示例成员\n\n${Array.from(
            { length: 6 },
            () =>
              '以下是待发送的材料原文。请核对收件人与内容，确认后继续处理。此处使用示例材料检验长内容的展开与收起，不会发送真实消息。',
          ).join('\n\n')}`,
          multiple: params.get('view') === 'multiple',
          choices: [
            { id: 'send', label: '确认发送' },
            { id: 'hold', label: '暂不发送' },
          ],
        },
      };
if (pending.request.type === 'input' && pending.request.multiple) {
  pending = {
    ...pending,
    request: {
      ...pending.request,
      prompt: '文档需要包含哪些材料？可选择多项。',
      choices: [
        { id: 'summary', label: '摘要' },
        { id: 'source', label: '原始材料' },
        { id: 'appendix', label: '附录' },
      ],
    },
  };
}
const frame = {
  v: 2,
  runId: 'r',
  seq: 2,
  ts: 2,
  kind: 'request',
  id: pending.id,
  request: pending.request,
} as RequestFrame;
const transcript = applyFrame(
  applyFrame(emptyTranscript(), {
    v: 2,
    runId: 'r',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: { type: 'tool.finished', callId: 'c', name: 'Read', kind: 'read', status: 'ok' },
  }),
  frame,
);
function Preview() {
  const [answered, setAnswered] = useState(false);
  const [outcomes, setOutcomes] = useState<NonNullable<UiSession['requestOutcomes']>>({});
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <div style={{ maxWidth: 1000, margin: '36px auto', padding: 24 }}>
        <p>
          实现验收 · {pending.request.type === 'permission' ? '审批' : '提问'} ·
          示例数据，不执行外部操作
        </p>
        <RequestInteractionProvider
          pending={answered ? undefined : pending}
          onAnswer={async (answer) => {
            setOutcomes({ [pending.id]: answeredPartsOf(answer) });
            setAnswered(true);
            return true;
          }}
        >
          <TranscriptPane
            transcript={transcript}
            session={{
              sessionId: 'preview',
              workspaceId: 'preview',
              phase: 'needs-input',
              pendingRequests: answered ? [] : [pending],
              requestOutcomes: outcomes,
            }}
          />
          <div style={{ marginTop: 48 }} data-preview-composer>
            <AppComposer
              workspaceId="preview"
              sandboxMode="workspace-write"
              placement="transcript"
              dispatch={() => undefined}
              busy={!answered}
              {...(answered ? {} : { pending })}
            />
          </div>
          <button data-remote-answer onClick={() => setAnswered(true)}>
            模拟通道已回答
          </button>
        </RequestInteractionProvider>
      </div>
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Preview />);
