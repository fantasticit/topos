/**
 * 浏览器夹具（切片 B 对照截图用）：真实 `EngineSettings` 与真实 `GrantRecoveryRow`，按查询参数给出
 * 每款引擎的展示态。只喂脱敏样本，不连宿主、不启动任何程序；动作点击只记一次。
 *
 * - `view=settings`（缺省）：`codex=<态>&claude=<态>`，态取判据表的展示态名；`detecting` 永远不交回。
 * - `view=composer`：`display=<态>`，`long` 时引擎名拉长核对不溢出。
 * - `scheme=dark`、`motion=reduce` 分别切暗色与减少动态效果。
 */
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/theme/button-geometry.css';
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';
import { GrantRecoveryRow } from '@/surface/composer/GrantRecoveryRow.js';
import { ENGINE_VIEWS, reasonOf, type EngineDisplay } from '@/surface/model/engine-view.js';
import type { Availability, LocalEnginesPort, LoginProgress } from '@/surface/model/types.js';
import { EngineSettings } from '@/surface/ui/EngineSettings.js';
import '@/surface/shared/surface.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
if (query.get('motion') === 'reduce') {
  document.documentElement.dataset['motion'] = 'reduce';
}

const SAMPLES: Readonly<Record<string, { check: Availability; login?: LoginProgress }>> = {
  ready: { check: { state: 'ready', version: '2.1.0' } },
  'not-installed': {
    check: {
      state: 'not-installed',
      cause: 'program-missing',
      guideUrl: 'https://127.0.0.1/guide',
    },
  },
  'grant-missing': { check: { state: 'permission-required', cause: 'grant-missing' } },
  'program-changed': { check: { state: 'permission-required', cause: 'program-changed' } },
  'signed-out': { check: { state: 'not-authenticated', cause: 'signed-out' } },
  'login-waiting': {
    check: { state: 'not-authenticated', cause: 'signed-out' },
    login: { phase: 'waiting' },
  },
  'login-timeout': {
    check: { state: 'not-authenticated', cause: 'signed-out' },
    login: { phase: 'timed-out' },
  },
  'login-failed': {
    check: { state: 'not-authenticated', cause: 'signed-out' },
    login: { phase: 'failed', detail: 'Error: login cancelled by remote (status 401)' },
  },
  'check-failed': {
    check: {
      state: 'check-failed',
      cause: 'unknown',
      detail: 'error: unexpected argument --output-format found',
      detailSource: 'program',
    },
  },
  incompatible: {
    check: {
      state: 'incompatible',
      cause: 'capability-missing',
      detail: '程序未返回有效版本。',
      guideUrl: 'https://127.0.0.1/guide',
    },
  },
  'auth-unknown': {
    check: { state: 'auth-unknown', cause: 'unknown', detail: '程序未报告登录状态。' },
  },
};

/** 档案标识 `engine:<引擎>` 对应查询参数：`codex` 与 `claude`。 */
function sampleOf(id: string) {
  return query.get(id.endsWith('codex') ? 'codex' : 'claude') ?? 'grant-missing';
}

const record = (action: string) => {
  document.documentElement.dataset['fixtureAction'] = action;
};

const port: LocalEnginesPort = {
  list: async () => ({ profiles: [], checks: [] }),
  check: (id) => {
    const name = sampleOf(id);
    return name === 'detecting'
      ? new Promise<Availability>(() => undefined)
      : Promise.resolve({ ...SAMPLES[name]!.check, profileId: id, checkedAt: 1 });
  },
  login: async (id, action) => {
    record(`login:${action}`);
    return SAMPLES[sampleOf(id)]?.login ?? { phase: 'idle' };
  },
  authorize: async () => {
    // 已授权时平台不弹窗、直接交回确认；夹具只记一次。
    record('authorize');
    return true;
  },
  revoke: async () => record('revoke'),
  openGuide: async () => record('guide'),
};

function Composer() {
  const display = (query.get('display') ?? 'grant-missing') as EngineDisplay;
  const sample = SAMPLES[display] ?? SAMPLES['grant-missing']!;
  const subject = {
    name: query.has('long') ? 'Claude Code '.repeat(6).trim() : 'Claude Code',
    provider: 'claude',
  };
  const composer = ENGINE_VIEWS[display].composer!;
  return (
    <GrantRecoveryRow
      recovery={{
        display,
        message: composer.message(subject, { check: sample.check, now: Date.now() }),
        reason: reasonOf(display, subject, sample.check, sample.login),
        actions: composer.actions,
        busy: undefined,
        onAction: record,
        pending: composer.pending !== false,
      }}
      onConfigure={() => record('open-settings')}
    />
  );
}

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <main data-p0a-page>
      {query.get('view') === 'composer' ? (
        <div data-p0a-card>
          <textarea aria-label="输入任务描述" rows={2} />
          <Composer />
        </div>
      ) : (
        <section data-p0a-section>
          <h2>本机编程助手</h2>
          <EngineSettings port={port} />
        </section>
      )}
    </main>
  </ConfigProvider>,
);
