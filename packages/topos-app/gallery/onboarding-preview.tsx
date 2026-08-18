import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { Onboarding } from '@/Onboarding.js';
import { antdTheme } from '@/antd-theme.js';
import type { ColorScheme } from '@/theme.js';
import type { ListedModel, ListedWorkspace } from '@/live-state.js';
import 'antd/dist/reset.css';
import '@/tokens.css';
import '@/markdown.css';
import '@/antd-button.css';
import './gallery.css';

/** 引导页的三步各摆一屏，亮暗各一份——它是新用户看到的第一屏，不该只在开发机上验过。 */
const WORKSPACE: ListedWorkspace = { id: 'ws1', name: 'ws1' };
const MODEL = {
  id: 'm1',
  displayName: 'sonnet',
  baseUrl: 'http://127.0.0.1:8080',
  model: 'claude-sonnet-5',
  apiKeySet: true,
} as unknown as ListedModel;

const CASES = [
  { label: '全新机器：三步都缺', facts: { displayName: '', workspaces: [], models: [] } },
  { label: '只缺工作区', facts: { displayName: '老赵', workspaces: [], models: [MODEL] } },
  { label: '只缺模型', facts: { displayName: '老赵', workspaces: [WORKSPACE], models: [] } },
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
                  onSaveName={() => undefined}
                  onSkipName={() => undefined}
                  onCreateWorkspace={() => undefined}
                  onSaveModel={() => undefined}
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
