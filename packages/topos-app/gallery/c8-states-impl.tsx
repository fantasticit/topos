/**
 * 硬切 C8-6 平台新增可见态的**实现真身**（design §23.15 S-APP-13a/b/c、S-APP-14、S-APP-17）：真
 * `HolderNotice` + 真 `AppComposer`（收起态）、真 `ComposerQueue`（恢复空窗）、真 `FilePicker` + 真
 * 「提供 @ 选项的插件已停用」说明行。中性合成插件、示例数据；`?frame=…`、`?scheme=dark`、`?narrow=1`。
 */
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { holderGateOf } from '@/features/conversation/model/composer/holder-gate.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerAddressContext } from '@/features/conversation/ui/composer/composer-address.js';
import { dormantFooterOf } from '@/features/conversation/ui/composer/DormantMentionNotes.js';
import { HolderNotice } from '@/features/conversation/ui/composer/HolderNotice.js';
import { ComposerQueue } from '@/features/conversation/ui/queue/ComposerQueue.js';
import { FilePicker } from '@/features/workspaces/index.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';
import '@/shared/theme/ui-material.css';

const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
const narrow = params.get('narrow') === '1';
const frame = params.get('frame') ?? 'holder-blocked';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const HOLDER = '@fixture/runtime';
const ROW = { id: HOLDER, capability: { title: 'Agent 运行时' } };
const actions = {
  onOpenPlugins: () => undefined,
  onNewTask: () => undefined,
  onRetry: () => undefined,
};
const STATE_OF: Record<string, string> = {
  'holder-blocked': 'disabled',
  'holder-starting': 'activating',
  'holder-failed': 'failed',
};

function lockOf(kind: string): 'input' | 'send' | undefined {
  if (kind === 'open') {
    return undefined;
  }
  return kind === 'blocked' ? 'input' : 'send';
}

function Holder() {
  const gate =
    frame === 'holder-absent'
      ? holderGateOf(HOLDER, [])
      : holderGateOf(HOLDER, [{ ...ROW, state: STATE_OF[frame] ?? 'disabled' }]);
  const lock = lockOf(gate.kind);
  return (
    <>
      <HolderNotice gate={gate} bodyId="holder-body" actions={actions} />
      {/* 归属插件在：这一句交给它，主模型那几样选择收起（与真实输入坞同一条判据）。 */}
      <ComposerAddressContext.Provider value={{ holder: HOLDER, annotate: () => undefined }}>
        <AppComposer
          workspaceId="w1"
          sandboxMode="workspace-write"
          placement="transcript"
          dispatch={() => undefined}
          pendingPrompt={gate.kind === 'blocked' ? '' : '请把重试上限也改成可配置的'}
          lock={lock}
          lockDescription="holder-body"
          {...(gate.kind === 'blocked'
            ? {
                placeholder:
                  gate.notice.action === 'new-task'
                    ? '此会话无法继续，请新建任务'
                    : '启用「Agent 运行时」后可继续此会话',
              }
            : {})}
        />
      </ComposerAddressContext.Provider>
    </>
  );
}

function Queue() {
  return (
    <ComposerQueue
      items={[]}
      restoring
      onPromote={() => undefined}
      onRemove={() => undefined}
      onRecall={() => undefined}
      onReorder={() => undefined}
    />
  );
}

function Mentions() {
  return (
    <div style={{ position: 'relative', marginTop: 420, height: 1 }}>
      <FilePicker
        files={[{ id: 'src/login/retry.ts', name: 'retry.ts', origin: 'workspace' }]}
        mentions={[
          {
            owner: '@fixture/roster',
            source: 'people',
            title: 'Agent',
            candidates: [
              { owner: '@fixture/roster', source: 'people', id: 'reviewer', label: '代码审查员' },
            ],
          },
        ]}
        active={-1}
        canUpload={false}
        onHover={() => undefined}
        onPickMention={() => undefined}
        onPick={() => undefined}
        footer={dormantFooterOf(
          [{ owner: HOLDER, title: 'Agent 运行时', source: '本机 Agent 运行时' }],
          () => undefined,
        )}
      />
    </div>
  );
}

function Frame() {
  if (frame === 'queue-restoring') {
    return <Queue />;
  }
  if (frame === 'mention-dormant') {
    return <Mentions />;
  }
  return <Holder />;
}

createRoot(document.querySelector('#root')!).render(
  <ConfigProvider theme={antdTheme(scheme, 14)} button={{ autoInsertSpace: false }}>
    <div
      data-c8-frame={frame}
      style={{ width: narrow ? 358 : 760, padding: '24px 16px', boxSizing: 'border-box' }}
    >
      <Frame />
    </div>
  </ConfigProvider>,
);
