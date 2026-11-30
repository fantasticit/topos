/** R28 几何夹具使用真实组件与样式，仅替换宿主能力；不能替代原生窗口验收。 */
import 'antd/dist/reset.css';
import wallpaper from '../packages/topos-plugin-app-theme/assets/wallpapers/rain.webp';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CreateWorkspaceModal } from '@/features/workspaces/ui/CreateWorkspaceModal.js';
import { FolderPickerProvider } from '@/shared/ui/FolderPickerProvider.js';
import { SecurityAuditList } from '@/features/security/ui/SecurityAuditList.js';
import { AppShortcutSettings } from '@/features/preferences/ui/AppShortcutSettings.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/app-shortcuts.js';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { ProductAvatar } from '@/shared/ui/ProductAvatar.js';
import { TerminalScreen } from '@fixture/terminal/terminal-screen.js';
import terminalStyles from '@fixture/terminal/terminal.module.css';
import { ComposerDock } from '@/features/conversation/ui/composer/ComposerDock.js';
import { initialState } from '@/app/composition/app-state.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import appIcon from '@/assets/meyli/meyli-app-icon-128.png';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';

const params = new URLSearchParams(location.search);
if (params.has('large')) {
  document.documentElement.style.fontSize = '20px';
}
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
Object.assign(document.documentElement.dataset, {
  scheme,
  bgImage: 'on',
  controlStyle: 'illustrated',
});
if (params.has('reduce')) {
  document.documentElement.dataset.reducedTransparency = 'true';
}
document.body.style.margin = '0';
document.body.style.backgroundImage = `url(${wallpaper})`;
document.body.style.backgroundSize = 'cover';
const events = Array.from({ length: 4 }, (_, index) => ({
  id: String(index),
  type: 'approval',
  at: Date.now(),
  actionSummary: '执行请求与长摘要'.repeat(index + 1),
  targetSummary: `bash · /workspace/${'long-directory/'.repeat(12)} · SHA-256 ${'a'.repeat(64)}`,
  decision: 'allow',
  source: 'user',
}));
const terminal = { id: 't', generation: 'g', workspaceId: 'w', sessionId: 's', state: 'running' };
const terminalClient = {
  call: async () => undefined,
  callControl: async () => ({ ...terminal, chunks: [], sequence: 0, gap: false }),
};
function Fixture() {
  const [target, setTarget] = useState(false);
  const [selected, setSelected] = useState('');
  const testCase = params.get('case');
  return (
    <SurfaceConfigProvider scheme={scheme}>
      <main
        data-target={String(target)}
        data-fixture-ready
        style={{ padding: 16, fontSize: params.has('large') ? 20 : undefined }}
      >
        <output data-selection>{selected}</output>
        {testCase === 'workspace' ? (
          <FolderPickerProvider pick={async () => '/workspace/project'}>
            <CreateWorkspaceModal
              open
              onClose={() => undefined}
              onConfirm={async (_id, root) => setSelected(root ?? '')}
            />
          </FolderPickerProvider>
        ) : null}
        {testCase === 'audit' ? (
          <div style={{ container: 'security / inline-size' }}>
            <SecurityAuditList items={events as never} onOpen={(event) => setSelected(event.id)} />
          </div>
        ) : null}
        {testCase === 'settings' ? (
          <>
            <AppShortcutSettings shortcuts={DEFAULT_APP_SHORTCUTS} onChange={() => undefined} />
            <SettingsGroup title="显示">
              <SettingsRow title="其他设置">配置</SettingsRow>
            </SettingsGroup>
            <div data-avatar style={{ width: 36, height: 36 }}>
              <ProductAvatar />
            </div>
            <img data-reference-icon src={appIcon} width={36} />
          </>
        ) : null}
        {testCase === 'terminal' ? (
          <div data-terminal-panel className={terminalStyles.workspace} style={{ height: 500 }}>
            <div className={terminalStyles.toolbar}>终端</div>
            <div style={{ flex: 1, position: 'relative', minHeight: 0 }} data-terminal-body>
              <TerminalScreen
                terminal={terminal}
                client={terminalClient as never}
                active
                update={() => undefined}
                fail={setSelected}
              />
            </div>
          </div>
        ) : null}
        {testCase === 'composer' ? (
          <>
            <button data-switch onClick={() => setTarget((v) => !v)}>
              切换会话
            </button>
            <ComposerDock
              state={{ ...initialState(), workspaceId: 'w', currentSessionId: target ? 'b' : 'a' }}
              dispatch={() => undefined}
              placement="transcript"
              thinking={{ value: 'high', onChange: () => undefined }}
              workspaces={[{ id: 'w', name: target ? '长工作区名称'.repeat(12) : '工作区' }]}
              files={[]}
              current={undefined}
              lastError=""
              models={[
                {
                  id: 'm',
                  channelId: 'c',
                  channelDisplayName: '配置来源',
                  displayName: target ? '长名称模型'.repeat(12) : '模型',
                  remoteModelId: 'm',
                  available: true,
                  thinking: {
                    kind: 'levels',
                    mapping: 'reasoning_effort',
                    defaultValue: 'high',
                    options: [{ value: 'high', label: '高', enabled: true }],
                  },
                  purpose: 'chat',
                  defaults: { purpose: 'chat' },
                  references: [],
                  inputModalities: ['text'],
                  outputModalities: ['text'],
                },
              ]}
              currentModelId="m"
              onSend={() => undefined}
              onStop={() => undefined}
              onAnswer={() => undefined}
              onSelectWorkspace={() => undefined}
              onCreateWorkspace={() => undefined}
              onSelectModel={() => undefined}
            />
          </>
        ) : null}
      </main>
    </SurfaceConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
