/**
 * P1-c 浏览器夹具：真实模型菜单（app 薄封装 + 平台下拉）里的整会话引擎行（M01）与触发器引擎图标（M02）。
 * 查询参数：`scheme=light|dark`、`long`（超长模型名与引擎名）。
 * 只用中性样本与自绘示例图标；宿主桥是假的，只答模型设置与引擎列表两样。
 */
import 'antd/dist/reset.css';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { BrandIconProvider } from '@topos/ui/shared/ui/BrandIcon.js';
import { ComposerModel } from '@/features/models/ui/ComposerModel.js';
import {
  ModelRuntimeProvider,
  TaskModelScope,
  useTaskModelChoice,
} from '@/features/models/application/task-model-choice.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
const long = query.has('long');

const svg = (fill: string) =>
  `data:image/svg+xml;base64,${btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="6" fill="${fill}"/></svg>`,
  )}`;
const icons = new Map([
  ['seed-a', { src: svg('#4f6bed'), darkSrc: svg('#c9d3ff') }],
  ['seed-b', { src: svg('#c2410c'), darkSrc: svg('#fdba74') }],
]);

const model: ListedModel = {
  id: 'p',
  channelId: 'c',
  channelDisplayName: '示例来源甲',
  displayName: '示例模型一',
  remoteModelId: 'remote',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  available: true,
  references: [],
};
const name = (base: string) => (long ? base.repeat(8) : base);
const rows = [
  {
    owner: '示例插件甲',
    engineId: 'engine-a',
    ref: 'model-1',
    displayName: name('示例模型一'),
    engineTitle: name('示例引擎甲'),
    brandIcon: 'seed-a',
    sourceId: 'source-a',
    sourceTitle: '示例来源甲',
    ready: true,
    permissionLevels: ['ask-outside'],
  },
  {
    owner: '示例插件甲',
    engineId: 'engine-b',
    ref: 'model-2',
    displayName: name('示例模型二'),
    engineTitle: name('示例引擎乙'),
    brandIcon: 'seed-b',
    sourceId: 'source-b',
    sourceTitle: '示例来源乙',
    capabilities: { thinking: true },
    ready: true,
    permissionLevels: ['ask-outside'],
  },
];
const bridge: HostBridge = {
  call: async (method: string) => {
    if (method === 'session.engines.list') {
      return { models: rows, failures: [] };
    }
    return method === 'model.presentation.get'
      ? { revision: 1, grouping: 'provider', sourceOrder: [], hiddenProfileIds: [], groups: [] }
      : {};
  },
  attach: () => undefined,
  subscribe: () => () => undefined,
  close: () => undefined,
  closed: Promise.resolve(),
};

function Toolbar() {
  const scope = useTaskModelChoice('w', 's');
  return (
    <TaskModelScope value={scope}>
      <div data-p1c-toolbar>
        <ComposerModel
          models={[model]}
          currentModelId="p"
          onSelect={() => undefined}
          onConfigure={() => undefined}
        />
      </div>
    </TaskModelScope>
  );
}

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <ModelRuntimeProvider bridge={bridge}>
      <BrandIconProvider icons={icons}>
        <div data-p1c-page>
          <Toolbar />
        </div>
      </BrandIconProvider>
    </ModelRuntimeProvider>
  </ConfigProvider>,
);
