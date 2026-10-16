/**
 * 插件页 A2 的实现验收页（design §23.6 S-PLUGIN-A2-01/02/04/05）。
 *
 * `?frame=empty|rejected|builtin|error&scheme=light|dark`。示例插件名与命令与初稿一致，
 * 均为虚构。`plugin-page-a2.browser.test.ts` 用它做窄窗口与长文本的布局断言，并在
 * 设了 `TOPOS_A2_SHOTS` 时把每一帧截图写到那个目录。
 */
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { PluginsPane } from '@/app/composition/AppPanes.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import type {
  PluginCommandsRead,
  RejectedSlashCommand,
} from '@/features/capabilities/model/index.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
const frame = query.get('frame') ?? 'rejected';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const NOTES = '@fixture/plugin-notes';
const SCHEDULE = '@fixture/plugin-schedule';
const CHANNELS = '@fixture/plugin-channels';
const MEMORY = '@fixture/plugin-recall';
const PIPELINE = '@fixture/plugin-pipeline';
const CHECKLIST = '@fixture/plugin-checklist';
const LONG_CATALOG = '@fixture/plugin-long-catalog';
const LONG_MODELLED = '@fixture/plugin-long-modelled';
const LONG_TITLE = '企业级跨部门协同审批与合规留痕自动化流程编排及归档检索一体化服务';

function catalogRow(
  id: string,
  title: string,
  description: string,
  state: PluginCatalogRow['state'] = 'active',
): PluginCatalogRow {
  return {
    id,
    version: '1.0.0',
    digest: `sha256-${id}`,
    source: 'bundled',
    state,
    capability: { title, description, icon: null },
    surfaces: [
      {
        pluginId: id,
        pluginState: state,
        id: `${id}:settings`,
        title: `${title}设置`,
        icon: 'sliders',
        slot: 'settings',
        layout: 'panel',
        lifecycle: 'management',
      },
    ],
  };
}

const catalog: PluginCatalogRow[] = [
  catalogRow(NOTES, '知识库', '在工作区中维护由模型整理、供您阅读的资料页，并提供检索与摘要命令。'),
  catalogRow(SCHEDULE, '定时任务', '按计划在指定工作区中自动执行任务，并保留每一次运行的记录。'),
  catalogRow(
    LONG_CATALOG,
    LONG_TITLE,
    '能力表不认识的目录插件，标题很长，用于验证换行与按钮不被挤出。',
  ),
  catalogRow(CHANNELS, '消息通道', '把企业即时通讯中的对话接入固定任务会话。', 'disabled'),
];

function capability(
  id: string,
  packageName: string,
  title: string,
  description: string,
  extra: Partial<CapabilityRow> = {},
): CapabilityRow {
  return { id, packageName, title, description, enabled: true, selfEnabled: true, ...extra };
}

/*
 * 带设置页面的目录插件在「内置插件」组同样有一张能力卡（启用与停用都在那里），
 * 因此撞名理由能指向「在下方「内置插件」一组中停用」。
 */
const capabilities: CapabilityRow[] = [
  capability('long-modelled', LONG_MODELLED, LONG_TITLE, '只有模型槽、没有设置界面的内置插件。', {
    models: [
      {
        key: 'fixture.long',
        label: '处理模型',
        requirements: { anyOf: [{ purpose: 'chat' }] },
        profileId: null,
      },
    ],
  }),
  capability('notes', NOTES, '知识库', '在工作区中维护由模型整理、供您阅读的资料页。', {
    icon: { kind: 'symbol', name: 'book-open' },
  }),
  capability('schedule', SCHEDULE, '定时任务', '按计划在指定工作区中自动执行任务。', {
    icon: { kind: 'symbol', name: 'clock-countdown' },
  }),
  capability('recall', MEMORY, '记忆', '在会话之间保留您确认过的偏好与事实，供后续任务参考。', {
    icon: { kind: 'symbol', name: 'brain' },
  }),
  capability(
    'pipeline',
    PIPELINE,
    '工作流',
    '按预先定义的步骤编排多段任务，并在每一步之间保留结果。',
    {
      icon: { kind: 'symbol', name: 'flow-arrow' },
    },
  ),
  capability('checklist', CHECKLIST, '工作项', '记录清单、后台作业与跨会话任务的执行进度。', {
    icon: { kind: 'symbol', name: 'list-checks' },
    pinned: '清单、后台作业与跨会话任务依赖此项。',
  }),
];

function rejection(
  pluginId: string,
  name: string,
  code: RejectedSlashCommand['code'],
  counterparts: readonly string[] = [],
): RejectedSlashCommand {
  return { pluginId, name, code, counterparts };
}

const REJECTED: Record<string, readonly RejectedSlashCommand[]> = {
  empty: [],
  error: [],
  rejected: [
    rejection(NOTES, 'summary', 'plugin-conflict', [SCHEDULE]),
    rejection(NOTES, 'help', 'builtin-conflict'),
    rejection(SCHEDULE, 'summary', 'plugin-conflict', [NOTES]),
    rejection(
      '@fixture/plugin-unknown',
      'export_report_with_a_deliberately_long_command_name',
      'invalid',
    ),
  ],
  builtin: [rejection(MEMORY, 'plan', 'reserved-conflict', [PIPELINE])],
};

const read: PluginCommandsRead = frame === 'error' ? 'failed' : 'ok';

/*
 * 两组卡片挂的都是目录插件的 id：示例里「知识库」「定时任务」只在可配置组有卡，
 * 「记忆」「工作流」只在内置组有卡——与初稿 S-PLUGIN-A2-02/04 的归属一致。
 */
createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme(scheme)} button={{ autoInsertSpace: false }}>
    <main
      style={{
        padding: '24px var(--space-page-inline) 40px',
        color: 'hsl(var(--foreground))',
        maxWidth: 1280,
        boxSizing: 'border-box',
      }}
    >
      <h1 style={{ margin: '0 0 12px', fontSize: 'var(--fs-xl)', fontWeight: 600 }}>插件</h1>
      <PluginsPane
        pluginCatalog={catalog}
        capabilities={capabilities}
        commandRejections={REJECTED[frame] ?? []}
        pluginCommandsRead={read}
        onRetryPluginCommands={() => new Promise((resolve) => setTimeout(resolve, 60_000))}
        onSetCapabilityEnabled={() => undefined}
        onOpenPluginConfig={(pluginId) => {
          document.body.dataset['configOpened'] = pluginId;
        }}
      />
    </main>
  </ConfigProvider>,
);
