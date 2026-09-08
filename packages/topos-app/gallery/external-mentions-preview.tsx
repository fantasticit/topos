/** 正式输入框与转录组件的离线验收，不连接宿主、不启动外部程序。 */
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { ConfigProvider } from 'antd';
import { createServerJournal, REPLAY_NOTICE_CODES, unknownAgentEvent } from '@topos/core/protocol';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { RequestInteractionProvider } from '@/features/conversation/ui/requests/RequestInteractionProvider.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import {
  emptyTranscript,
  applyFrame,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { recipientOf } from '@/shared/lib/recipient.js';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import { applyAppearance, DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import './external-mentions-preview.css';

const parameters = new URLSearchParams(location.search);
const scheme = parameters.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
applyAppearance(document.documentElement, DEFAULT_APPEARANCE, scheme);
const journal = createServerJournal({ runId: 'preview' });
let initial = applyFrame(
  emptyTranscript(),
  journal.event({
    type: 'notice',
    level: 'info',
    code: REPLAY_NOTICE_CODES.user,
    message: '@agent{codex|Codex} 检查参数校验并补充测试。',
  }),
);
initial = applyFrame(
  initial,
  journal.event(
    unknownAgentEvent('topos.external-agent.message', {
      type: 'topos.external-agent.message',
      agent: 'Codex',
      messageId: 'previous',
      text: '已检查输入边界并补充对应测试。修改保存在独立工作树中，可以继续追加指令或审阅差异。',
      done: true,
    }),
  ),
);

function Preview() {
  const [project, setProject] = useState('D:/Projects/sample');
  const [transcript, setTranscript] = useState(initial);
  const [awaiting, setAwaiting] = useState(parameters.get('scene') === 'authorization');
  const pending = awaiting
    ? {
        id: 'authorization',
        request: {
          type: 'input' as const,
          prompt:
            '授权外部任务\n\nAgent：Codex  \n程序：codex  \n项目目录：D:/Projects/sample  \n实际执行目录：D:/AgentWorktrees/sample/task-42  \nGit 基线：main · b837153f\n\n从 HEAD 创建，不复制源目录未提交修改。\n\n任务：检查参数校验并补充测试。\n\n执行权限：本任务完全访问。外部 CLI 使用内置工具执行操作，Topos 不逐项审批内部调用。工作目录与工作树不构成强制沙箱。授权仅在当前宿主生命周期内对本任务有效。',
          choices: [
            { id: 'reject', label: '暂不执行' },
            { id: 'authorize-task', label: '授权并执行' },
          ],
        },
      }
    : undefined;
  return (
    <RequestInteractionProvider
      pending={pending}
      onAnswer={async () => {
        setAwaiting(false);
        return true;
      }}
    >
      <main className="mentions-preview">
        <header>
          <strong>{BRAND_NAME}</strong>
          <span>检查参数校验</span>
        </header>
        <section className="mentions-history">
          <TranscriptPane
            transcript={
              pending === undefined
                ? transcript
                : applyFrame(transcript, journal.request(pending.id, pending.request))
            }
            session={{
              sessionId: 'parent',
              workspaceId: 'workspace',
              phase: awaiting ? 'needs-input' : 'idle',
              pendingRequests: pending === undefined ? [] : [pending],
            }}
          />
        </section>
        <section className="mentions-composer">
          <AppComposer
            workspaceId="workspace"
            sandboxMode="read-only"
            placement="transcript"
            dispatch={() => undefined}
            workspaces={[{ id: 'workspace', name: '项目研发' }]}
            recipients={{
              options: [
                { id: 'codex', label: 'Codex' },
                { id: 'claude', label: 'Claude Code' },
                { id: '', label: BRAND_NAME, aliases: ['topos'] },
              ],
              project,
              onProjectChange: setProject,
              onOpen: () => undefined,
              onConfigure: () => undefined,
              ...(awaiting ? { initial: { id: 'codex', label: 'Codex' } } : {}),
            }}
            files={[{ id: 'uploads/README.md', name: 'README.md', origin: 'workspace' }]}
            {...(pending === undefined ? {} : { pending })}
            busy={awaiting}
            onAnswer={() => setAwaiting(false)}
            onStop={() => setAwaiting(false)}
            onSend={(payload) => {
              const recipient = recipientOf(payload.text);
              setTranscript((previous) => {
                const sent = applyFrame(
                  previous,
                  journal.event({
                    type: 'notice',
                    level: 'info',
                    code: REPLAY_NOTICE_CODES.user,
                    message: payload.text,
                  }),
                );
                return applyFrame(
                  sent,
                  journal.event(
                    unknownAgentEvent('topos.external-agent.message', {
                      type: 'topos.external-agent.message',
                      agent: recipient?.label ?? BRAND_NAME,
                      messageId: String(sent.rows.length),
                      text: '已记录本次交互。此页面仅验证输入与展示，不执行外部任务。',
                      done: true,
                    }),
                  ),
                );
              });
            }}
          />
        </section>
        <footer>实现验收夹具 · 本页使用模拟对话数据</footer>
      </main>
    </RequestInteractionProvider>
  );
}
createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme, 14, false)} button={{ autoInsertSpace: false }}>
    <Preview />
  </ConfigProvider>,
);
