/**
 * P1-f / P1-g 浏览器夹具：真实 `ComposerDock`（平台输入坞）在模型优先持有的引擎会话里，底部插件
 * 扩展位放真实的恢复行 `GrantBand`。真实宿主里两者隔着插件界面桥；这里用平台同一个
 * `useComposerPort` 口子把 `composer.draft` / `composer.holdSend` / `composer.openModelMenu`
 * 三项请求接上，其余插件请求答空。只用脱敏样本，不连宿主。
 *
 * 查询参数：`scheme=light|dark`；`kind=missing|version|program-changed|signed-out`。
 */
import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { initialState } from '@/app/composition/app-state.js';
import { useComposerPort } from '@/app/composition/plugin-composer-port.js';
import { ComposerDock } from '@/features/conversation/ui/composer/ComposerDock.js';
import { ModelRuntimeProvider } from '@/features/models/application/task-model-choice.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import layout from '@/shared/ui/layout.module.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import { GrantBand } from '@fixture/external/entries/grant.js';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.background = 'hsl(var(--background))';

const OWNER = '示例插件甲';
const CHECKS: Readonly<Record<string, Record<string, unknown>>> = {
  missing: { state: 'not-installed', cause: 'program-missing' },
  version: {
    state: 'incompatible',
    cause: 'capability-missing',
    detail: `示例程序不支持本次执行所需的参数（${'--example-flag、'.repeat(8)}）。请更新程序后重试。`,
  },
  'program-changed': { state: 'permission-required', cause: 'program-changed' },
  'signed-out': { state: 'not-authenticated', cause: 'signed-out' },
};
const check = {
  profileId: 'engine:codex',
  checkedAt: 1,
  guideUrl: '',
  ...(CHECKS[query.get('kind') ?? 'missing'] ?? CHECKS['missing']),
};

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
const row = {
  owner: OWNER,
  engineId: 'codex',
  ref: 'codex:示例模型',
  displayName: '示例引擎模型',
  engineTitle: '示例引擎甲',
  brandIcon: 'seed-a',
  sourceId: 'source-a',
  sourceTitle: '示例来源乙',
  ready: false,
  permissionLevels: ['ask-outside', 'native-auto', 'full'],
};
const binding = {
  kind: 'engine',
  owner: OWNER,
  engineId: 'codex',
  ref: 'codex:示例模型',
  label: '示例引擎甲',
  permission: 'ask-outside',
} as const;

const bridge: HostBridge = {
  call: async (method: string) => {
    if (method === 'session.engines.list') {
      return { models: [row] };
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

/** 插件扩展位：真实恢复行，经平台口子说话（替代界面桥）。 */
function RecoveryAddon() {
  const port = useComposerPort(OWNER);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const client = useMemo(
    () => ({
      async call(capability: string, input?: { held?: boolean }) {
        if (capability === 'composer.draft') {
          return port.draft();
        }
        if (capability === 'composer.openModelMenu') {
          return { accepted: port.openModelMenu?.() ?? false };
        }
        if (capability === 'composer.holdSend') {
          return { accepted: port.holdSend?.(input?.held === true) ?? false };
        }
        return {};
      },
      async callControl(method: string) {
        return method === 'external-agent.list' ? { profiles: [], checks: [check] } : {};
      },
      subscribe: () => () => undefined,
      report: async () => undefined,
    }),
    [port],
  );
  return (
    <div ref={setRoot} data-p1fg-addon>
      {root === null ? null : <GrantBand client={client as never} root={root} />}
    </div>
  );
}

function Fixture() {
  return (
    <main
      className={layout.main}
      data-main="transcript"
      style={{ minHeight: '100vh', display: 'flex', padding: 16, boxSizing: 'border-box' }}
    >
      <div className={layout.stage} style={{ justifyContent: 'flex-end', width: '100%' }}>
        <ComposerDock
          state={{ ...initialState(), workspaceId: 'w', currentSessionId: 's1' }}
          dispatch={() => undefined}
          placement="transcript"
          workspaces={[{ id: 'w', name: '示例工作区' }]}
          files={[]}
          models={[model]}
          currentModelId="p"
          current={{
            sessionId: 's1',
            workspaceId: 'w',
            phase: 'idle',
            pendingRequests: [],
            presentation: { engineBinding: binding },
          }}
          holderId={OWNER}
          lastError=""
          onSend={() => {
            document.documentElement.dataset['p1fgSent'] = 'true';
          }}
          onStop={() => undefined}
          onAnswer={() => undefined}
          onSelectWorkspace={() => undefined}
          onCreateWorkspace={() => undefined}
          onSelectModel={() => undefined}
          thinking={{ value: undefined, onChange: () => undefined }}
          addonsBottom={<RecoveryAddon />}
        />
      </div>
    </main>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <ModelRuntimeProvider bridge={bridge}>
      <Fixture />
    </ModelRuntimeProvider>
  </ConfigProvider>,
);
