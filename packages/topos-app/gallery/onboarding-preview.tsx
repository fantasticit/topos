import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { Onboarding } from '@/app/onboarding/Onboarding.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import type { ColorScheme } from '@/shared/theme/theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/ui/markdown.css';
import 'antd/dist/reset.css';
import './gallery.css';

/** 引导页的三步各摆一屏，亮暗各一份——它是新用户看到的第一屏，不该只在开发机上验过。 */
const WORKSPACE: ListedWorkspace = { id: 'ws1', name: 'ws1' };
const MODEL = {
  id: 'm1',
  channelId: 'channel-1',
  channelDisplayName: '本地渠道',
  displayName: 'sonnet',
  remoteModelId: 'claude-sonnet-5',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  references: [],
} as const satisfies ListedModel;

const CASES = [
  {
    label: '全新机器：三步都缺',
    facts: { displayName: '', workspaces: [], models: [], currentModelId: null },
  },
  {
    label: '只缺工作区',
    facts: { displayName: '老赵', workspaces: [], models: [MODEL], currentModelId: 'm1' },
  },
  {
    label: '只缺模型',
    facts: { displayName: '老赵', workspaces: [WORKSPACE], models: [], currentModelId: null },
  },
];

function Scope(props: { scheme: ColorScheme }) {
  return (
    <div className="scope" data-scheme={props.scheme}>
      <div className="wrap">
        <h1 className="schemeHead">
          引导页
          <span>{props.scheme === 'dark' ? '暗色' : '亮色'}</span>
        </h1>
        <ConfigProvider theme={antdTheme(props.scheme)}>
          {CASES.map((one) => (
            <section className="sec" key={one.label}>
              <div className="secHead">
                <h2 className="secTitle">{one.label}</h2>
              </div>
              <div className="stage previewStage">
                <Onboarding
                  displayName={one.facts.displayName}
                  workspaces={one.facts.workspaces}
                  models={one.facts.models}
                  currentModelId={one.facts.currentModelId}
                  modelChannels={[]}
                  onSaveName={() => undefined}
                  onSkipName={() => undefined}
                  onCreateWorkspace={() => undefined}
                  onModelAction={async () => undefined}
                />
              </div>
            </section>
          ))}
        </ConfigProvider>
      </div>
    </div>
  );
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <>
      <Scope scheme="light" />
      <Scope scheme="dark" />
    </>,
  );
}
