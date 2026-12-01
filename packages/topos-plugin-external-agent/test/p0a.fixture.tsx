/**
 * P0-A 浏览器夹具：真实 `ExternalGrantRow` → `GrantRecoveryRow`，按查询参数给出一种恢复态。
 * 只喂脱敏样本，不连宿主；动作点击只记一次，用来核对键盘可达与不溢出。
 */
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/theme/button-geometry.css';
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';
import { ExternalGrantRow } from '@/surface/composer/ExternalGrantRow.js';
import type { GrantRecovery } from '@/surface/entries/use-grant-recovery.js';
import { recoveryOf } from '@/surface/model/recovery.js';
import type { Availability } from '@/surface/model/types.js';
import '@/surface/shared/surface.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
const checks: Readonly<Record<string, Availability>> = {
  missing: { state: 'not-installed', cause: 'program-missing' },
  version: {
    state: 'incompatible',
    cause: 'capability-missing',
    detail: `示例运行时 不支持本次执行所需的参数（${'--example-flag、'.repeat(8)}）。请更新程序后重试。`,
  },
  'program-changed': { state: 'permission-required', cause: 'program-changed' },
  'signed-out': { state: 'not-authenticated', cause: 'signed-out' },
};
const kind = query.get('kind') ?? 'missing';
const engine = query.has('long') ? '示例运行时'.repeat(6) : '示例运行时';
const base = recoveryOf(checks[kind], engine, true)!;
const recovery: GrantRecovery = {
  ...base,
  busy: undefined,
  onAction: (action) => {
    document.documentElement.dataset['p0aAction'] = action;
  },
};

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <main data-p0a-page>
      <div data-p0a-card>
        <textarea aria-label="输入任务描述" rows={2} />
        <ExternalGrantRow
          label={engine}
          recovery={recovery}
          recipients={{
            status: 'ready',
            options: [],
            project: '',
            onProjectChange: () => undefined,
            onOpen: () => undefined,
            onConfigure: () => undefined,
          }}
        />
      </div>
    </main>
  </ConfigProvider>,
);
