import { createRoot } from 'react-dom/client';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { ActionButton } from '@topos/ui/v6.js';
import type { SessionReplay } from '@topos/core/observability';
import { TrajectoryPane } from '@fixture/trajectory/ui/TrajectoryPane.js';
import { PrivacyScreen } from '@/features/preferences/ui/PrivacyScreen.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';

const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
Object.assign(document.documentElement.dataset, { scheme, bgImage: 'on' });
if (params.has('reduce')) {
  document.documentElement.dataset.reducedTransparency = 'true';
}
document.body.style.margin = '0';
const root = document.getElementById('root')!;
root.style.height = '100vh';
const replay: SessionReplay = {
  events: 4,
  runs: [
    {
      runId: 'r',
      status: 'ok',
      turns: 1,
      warnings: [],
      entries: [
        {
          kind: 'assistant',
          seq: 1,
          text: '已读取文件。'.repeat(100),
          toolCalls: [
            {
              callId: 'c',
              seq: 1,
              name: 'Read',
              outcome: 'error',
              code: 'READ_FAILED',
              input: { path: 'notes.md' },
              outputPreview: '文件不可用',
            },
          ],
        },
        { kind: 'other', seq: 2, eventType: 'extension' },
      ],
    },
  ],
};
const privacy = params.has('privacy');
createRoot(root).render(
  <SurfaceConfigProvider scheme={scheme}>
    {privacy ? (
      <>
        <div
          data-private-content
          style={{
            position: 'fixed',
            inset: 0,
            background: 'repeating-conic-gradient(red 0% 25%, cyan 0% 50%) 0 0 / 80px 80px',
          }}
        >
          底层敏感内容
        </div>
        <PrivacyScreen role="dialog" aria-label="隐私屏" aria-modal="true">
          <h1>工作内容已隐藏</h1>
          <p>按任意非修饰键或点击以恢复工作。</p>
          <ActionButton>恢复工作</ActionButton>
          <small>仅遮挡本应用内容，不改变系统锁定。</small>
        </PrivacyScreen>
      </>
    ) : (
      <TrajectoryPane
        active
        sessionId="r"
        pulse={0}
        load={async () => replay}
        codePreview={({ text }) => <pre>{text}</pre>}
      />
    )}
  </SurfaceConfigProvider>,
);
