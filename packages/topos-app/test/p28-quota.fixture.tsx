/**
 * P2-8 浏览器夹具：真实模型菜单（app 薄封装 + 平台下拉）与输入坞底部的来源额度摘要（Q01 / Q02）。
 * 查询参数：`scheme=light|dark`、`state=available|stale|unavailable|not-subscription`、
 * `motion=reduce`、`long`（超长来源名）。`unavailable` 与 `not-subscription` 时底部摘要与组头都不摆，
 * 页面上只剩模型触发器（2026-12-02 收尾修正）。
 * 只用中性样本（示例插件甲、示例来源甲 / 乙）；宿主桥是假的，只答模型设置、引擎列表与额度。
 */
import 'antd/dist/reset.css';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { BrandIconProvider } from '@topos/ui/shared/ui/BrandIcon.js';
import { ComposerModel } from '@/features/models/ui/ComposerModel.js';
import {
  ModelRuntimeProvider,
  TaskModelQuotaScope,
  rememberTaskModel,
  useTaskModelChoice,
} from '@/features/models/application/index.js';
import { ComposerSourceQuota } from '@/features/conversation/ui/composer/ComposerSourceQuota.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
if (query.get('motion') === 'reduce') {
  document.documentElement.dataset['motion'] = 'reduce';
}
const state = query.get('state') ?? 'available';
const long = query.has('long');

const svg = (fill: string) =>
  `data:image/svg+xml;base64,${btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="6" fill="${fill}"/></svg>`,
  )}`;
const icons = new Map([['seed-a', { src: svg('#4f6bed'), darkSrc: svg('#c9d3ff') }]]);

const model: ListedModel = {
  id: 'p',
  channelId: 'c',
  channelDisplayName: '示例来源丙',
  displayName: '示例模型零',
  remoteModelId: 'remote',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  available: true,
  references: [],
};
const OWNER = '示例插件甲';
const title = (base: string) => (long ? base.repeat(6) : base);
const rows = [
  {
    owner: OWNER,
    engineId: 'engine-a',
    ref: 'model-1',
    displayName: '示例模型一',
    engineTitle: '示例引擎甲',
    brandIcon: 'seed-a',
    sourceId: 'source-a',
    sourceTitle: title('示例来源甲'),
    ready: true,
    permissionLevels: ['ask-outside'],
  },
  {
    owner: OWNER,
    engineId: 'engine-b',
    ref: 'model-2',
    displayName: '示例模型二',
    engineTitle: '示例引擎乙',
    brandIcon: 'seed-a',
    sourceId: 'source-b',
    sourceTitle: title('示例来源乙'),
    ready: true,
    permissionLevels: ['ask-outside'],
  },
];
const now = Date.now();
const snapshot =
  state === 'available'
    ? {
        state,
        window: 'week',
        remainingPercent: 64,
        resetsAt: now + 3 * 86_400_000,
        capturedAt: now - 120_000,
      }
    : { state };
const bridge: HostBridge = {
  call: async (method: string) => {
    if (method === 'session.engines.list') {
      return { models: rows, failures: [] };
    }
    if (method === 'session.engines.quota') {
      return {
        quotas: [{ owner: OWNER, engineId: 'engine-a', sourceId: 'source-a', ...snapshot }],
        failures: [],
      };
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
rememberTaskModel(bridge, 'w', 's', {
  kind: 'engine',
  owner: OWNER,
  engineId: 'engine-a',
  ref: 'model-1',
});

function Composer() {
  const scope = useTaskModelChoice('w', 's');
  return (
    <TaskModelQuotaScope value={scope} busy={false}>
      <div data-p28-composer>
        <div data-p28-toolbar>
          <ComposerModel
            models={[model]}
            currentModelId="p"
            onSelect={() => undefined}
            onConfigure={() => undefined}
          />
        </div>
        <ComposerSourceQuota />
      </div>
    </TaskModelQuotaScope>
  );
}

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <ModelRuntimeProvider bridge={bridge}>
      <BrandIconProvider icons={icons}>
        <div data-p28-page>
          <Composer />
        </div>
      </BrandIconProvider>
    </ModelRuntimeProvider>
  </ConfigProvider>,
);
