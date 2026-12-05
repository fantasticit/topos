import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SurfaceConfigProvider } from '../../../../packages/topos-ui/src/shared/theme/SurfaceConfigProvider.js';
import { AutomationPane } from '../../../../packages/topos-plugin-automation/src/surface/ui/AutomationPane.js';
import { emptyAutomationDraft } from '../../../../packages/topos-plugin-automation/src/surface/model/automation-draft.js';
import '../../../../packages/topos-ui/src/shared/theme/tokens.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'light' ? 'light' : 'dark';
document.documentElement.dataset.scheme = scheme;
document.documentElement.dataset.theme = scheme;
const model = {
  id: 'local',
  channelId: 'local',
  displayName: '本机模型',
  channelDisplayName: '本机连接',
  remoteModelId: 'local',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  references: [],
};
function Fixture() {
  const [draft, setDraft] = useState<ReturnType<typeof emptyAutomationDraft>>();
  return (
    <SurfaceConfigProvider scheme={scheme}>
      <AutomationPane
        automation={{
          tasks: [],
          runs: [],
          error: '',
          service: { state: 'running', detail: '' },
          onNew: () => setDraft(emptyAutomationDraft('America/Los_Angeles')),
          ...(draft === undefined
            ? {}
            : {
                editing: {
                  taskId: 'qa-preview',
                  draft,
                  existing: false,
                  saved: false,
                  onChange: setDraft,
                  onClose: () => setDraft(undefined),
                  onSubmit: async () => {
                    throw new Error('验收夹具：保存失败，输入已保留。');
                  },
                },
              }),
        }}
        editor={{
          workspaces: [{ id: 'local', name: '本机工作区' }],
          models: [model],
          skills: [],
          summons: [],
          onConfigureModel: () => undefined,
          onManageSkills: () => undefined,
        }}
      />
    </SurfaceConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
