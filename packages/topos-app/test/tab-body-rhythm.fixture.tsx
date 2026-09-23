/**
 * **三个有页签的页面，一次性挂在同一张纸上。**
 *
 * 它只为一件事存在：让「页签那条下沿线 → 正文第一行文字」在**真浏览器里量得到**。
 * 三份 `tab-body-rhythm` 守卫都只扫 CSS 文本，因此它们看得见「谁写了哪条声明」，
 * 看不见「屏幕上那两段留白一样高吗」——同一个缺陷三次从它们底下走过去。
 *
 * 不连后台服务：三个面都接假端口，数据现造。
 */
import { createRoot } from 'react-dom/client';

import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import shell from '@/shared/ui/layout.module.css';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type McpPort } from '@/features/mcp/model/index.js';
import { type ConnectorPort } from '@/features/connectors/model/index.js';
import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import { ExternalAgentCenter } from '@/features/external-agent/ui/ExternalAgentCenter.js';
import type { ExternalAgentPort } from '@/features/external-agent/model/types.js';
import { SummonCatalogPane } from '@/features/skill-catalog/ui/SummonCatalog.js';
import type { SummonCard } from '@/features/skill-catalog/model/summon-catalog.js';
import { AutomationPane } from '@topos/plugin-automation/surface/ui/AutomationPane.js';
import type { AutomationPort } from '@topos/plugin-automation/surface/application/use-automation.js';
import { CollaborationPane } from '@topos/plugin-team/surface/CollaborationPane.js';
import type { CollaborationService } from '@topos/plugin-team/surface/model.js';
import { WikiPane } from '@topos/plugin-wiki/surface/ui/WikiPane.js';
import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const capabilities: CapabilityRow[] = Array.from({ length: 6 }, (_, index) => ({
  id: `plugin-${String(index)}`,
  packageName: `@topos/plugin-${String(index)}`,
  enabled: true,
  selfEnabled: true,
}));

const skills: readonly ListedAsset[] = Array.from({ length: 6 }, (_, index) => ({
  name: `skill-${String(index)}`,
  description: '一份技能的适用时机。',
}));

const agentCards: readonly SummonCard[] = Array.from({ length: 18 }, (_, index) => {
  const template: SummonCard =
    index % 2 === 0
      ? {
          kind: 'expert',
          id: `analyst-${String(index)}`,
          lead: '分析师',
          profession: '行业分析师',
          displayName: `分析师 ${String(index + 1)}`,
          displayDescription: '梳理资料并形成结论',
          category: index === 0 ? '行业咨询' : '其他',
          members: [],
          skills: [],
          source: 'package',
        }
      : {
          kind: 'expert',
          id: `designer-${String(index)}`,
          lead: '设计师',
          profession: '产品设计师',
          displayName: `设计师 ${String(index + 1)}`,
          displayDescription: '绘制产品方案',
          category: index === 1 ? '产品与设计' : '其他',
          members: [],
          skills: [],
          source: 'package',
        };
  return template;
});

const externalPort = {
  list: async () => ({
    profiles: [{ id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true }],
    checks: [],
  }),
} as unknown as ExternalAgentPort;

const EMPTY_TEST = { ok: true, servers: [], diagnostics: [], tools: [] };

const mcp: McpPort = {
  load: async () => ({ version: 1, servers: [] }),
  upsert: async () => ({ version: 1, servers: [] }),
  remove: async () => ({ version: 1, servers: [] }),
  setEnabled: async () => ({ version: 1, servers: [] }),
  test: async () => EMPTY_TEST,
  activate: async () => ({ test: EMPTY_TEST, config: { version: 1 as const, servers: [] } }),
  import: async () => ({ config: { version: 1, servers: [] }, errors: [] }),
};

const connectors: ConnectorPort = {
  load: async () => ({
    catalog: [],
    connections: [],
    bindings: [],
    deliveries: [],
    workspaces: [{ id: 'w1', name: '工作区' }],
  }),
  begin: async () => ({ id: 'a', status: 'pending' }) as never,
  poll: async () => ({ id: 'a', status: 'pending' }) as never,
  cancel: async () => undefined,
  configure: async () => undefined,
  update: async () => undefined,
  remove: async () => undefined,
  testSend: async () => undefined,
  retry: async () => undefined,
};

const automation: AutomationPort = {
  service: { state: 'running', detail: '' },
  error: '',
  tasks: Array.from({ length: 3 }, (_, index) => ({
    taskId: `task-${String(index)}`,
    name: `每日简报 ${String(index)}`,
    enabled: true,
    timeZone: 'Asia/Shanghai',
    trigger: {
      kind: 'calendar' as const,
      cadence: { unit: 'daily' as const },
      at: { hour: 9, minute: 0 },
    },
    nextRun: { state: 'scheduled' as const, atEpochMs: Date.now() + 3_600_000 },
    approvedMode: 'read-only' as const,
    workspaceId: 'w1',
  })),
  runs: Array.from({ length: 3 }, (_, index) => ({
    taskId: `task-${String(index)}`,
    taskName: `每日简报 ${String(index)}`,
    windowKey: `w-${String(index)}`,
    at: Date.now() - 3_600_000,
    status: 'succeeded' as const,
  })),
  editing: undefined,
  actionError: '',
};

const service: CollaborationService = {
  listAgents: async () => [
    {
      id: 'reviewer',
      expert: 'reviewer',
      displayName: '代码评审员',
      description: '复核改动',
      instructions: '只报阻断问题',
      tools: [],
      writable: true,
      runtime: { kind: 'topos' as const },
    },
  ],
  saveAgent: async () => undefined,
  removeAgent: async () => undefined,
  probeRemote: async () => ({ name: 'Remote', endpoint: 'https://127.0.0.1/a2a' }),
  saveTeam: async () => undefined,
  readTeam: async (_workspace: string, name: string) => ({
    name,
    displayName: name,
    description: '协作目标',
    charter: '协作目标',
    leader: 'topos-coordinator',
    members: [],
  }),
  removeTeam: async () => undefined,
};

/** 知识库那一屏：目录树 + 阅读区，数据现造，不连后台服务。 */
const wikiPort = {
  snapshot: buildWikiSnapshot([
    { path: 'gen/index.md', text: '# 目录\n\n- [[SCHEMA]]\n' },
    { path: 'SCHEMA.md', text: '# 约定\n\n这一份记着知识库的组织方式。\n' },
  ]),
  loading: false,
  error: undefined,
  refresh: () => undefined,
};

createRoot(document.getElementById('root') as HTMLElement).render(
  <div style={{ display: 'flex', flexDirection: 'column', gap: 60 }}>
    {/*
     * 插件页连着它上面那条工作栏一起摆：**「页标题 → 页签」那一笔在那条链上**
     * （工作栏的下内边距 + 正文层 20px 上内边距 + 插件页自己 −12px），
     * 少了工作栏就量不到它，而智能体页要对齐的正是这一笔。
     */}
    <section data-pane="plugins" className={shell.stage} style={{ height: 900, flex: '0 0 900px' }}>
      <AppWorkbar route="connectors" connected />
      <div className={shell.body} data-page-body="plugins">
        <ConnectorsPane
          capabilities={capabilities}
          skills={skills}
          experts={[]}
          mcp={mcp}
          connectors={connectors}
          defaultTab="plugins"
        />
      </div>
    </section>
    {/*
     * 知识库这一屏与「我的文件」共用同一层正文容器（`shell.body`）：页边距出在那一层，
     * 不出在页面里，所以这里的类名与插件页逐字相同——**那正是要量的东西**。
     */}
    <section data-pane="wiki" className={shell.stage} style={{ height: 900, flex: '0 0 900px' }}>
      <AppWorkbar route="wiki" connected />
      <div className={shell.body} data-page-body="wiki">
        <WikiPane
          port={wikiPort}
          workspaceId="w1"
          workspaces={[{ id: 'w1', name: '工作区' }]}
          onWorkspace={() => undefined}
          onCompose={() => undefined}
        />
      </div>
    </section>
    <section data-pane="automation" style={{ height: 900 }}>
      <AutomationPane automation={automation} keepAwake={{ enabled: false }} />
    </section>
    {/*
     * 智能体这一屏也连着工作栏一起摆：**它的页标题现在也由那条栏出**
     * （`topos-agent-modal-builders`）。正文那一层与产线逐字相同：智能体与插件页都只用
     * `body`，页边距和滚动范围由宿主统一提供。
     */}
    <section data-pane="agents" className={shell.stage} style={{ height: 900, flex: '0 0 900px' }}>
      <AppWorkbar route="agent-collaboration" connected />
      <div className={shell.body} data-page-body="agents">
        <CollaborationPane
          service={service}
          workspaceId="w1"
          experts={[{ id: 'writer', displayName: '文书', description: '写东西' }]}
          teams={[{ id: 'squad', displayName: '小队甲', members: ['reviewer'] }]}
          /*
           * **Agent 那一档的正文整片由宿主递进来**（`topos-agent-modal-builders` D2），
           * 就像运行时那一档一样。不给的话那一档正文是空的，量不到任何节奏。
           */
          agentCatalog={() => <SummonCatalogPane cards={agentCards} query="" />}
          externalAgents={<ExternalAgentCenter port={externalPort} />}
        />
      </div>
    </section>
  </div>,
);
