/**
 * 两块界面（成员卡 `member-cards` / 团队活动 `team-activity`）的**实现真身**预览：接一个本地替身
 * 客户端，夹具与 UX 初稿同一组成员（design §23.22 S-APP-19 / S-APP-20 的对照验收）。不连宿主。
 *
 * `?view=cards|activity`、`?scheme=dark`。成员卡快照由本插件真实的折叠出口（`withMemberCards`）从
 * 成员四帧算出，不是手写的卡。
 */
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/ui/markdown.css';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { AgentEvent } from '@topos/core';
import { createRoot } from 'react-dom/client';

import { memberActivityFrameOf } from '@/member-activity.js';
import { withMemberCards } from '@/member-card-store.js';
import { MEMBER_CARD_EVENT } from '@/protocol/member-cards.js';
import {
  memberFrameOf,
  memberReportEvent,
  memberStartedEvent,
  memberStatusEvent,
} from '@/protocol/member-frames.js';
import { paintSurfaceRoot } from '@/surface-shared/platform.js';
import { MemberCardsApp } from '@/surface-cards/MemberCardsApp.js';
import { TeamActivitySurface } from '@/surface-activity/TeamActivitySurface.js';
import '@/surface-cards/standalone.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
const view = query.get('view') === 'activity' ? 'activity' : 'cards';
const TEAM = 'pptx-squad';
/** 与 App 缺省字号同一档（真实运行时由平台的 `appearance.tokens` 交来）。 */
const TYPE_SIZE = 14;
const PROJECT = '/work/demo-repo';

const ASSIGNMENT = [
  '查清 PR294 的事实面貌：要解决什么问题、改了什么、当前状态',
  '',
  '1. 它要解决什么问题（引用 PR 描述 / issue 原话，原样保留）；',
  '2. 它实际改了哪些文件、哪些函数；',
  '3. 当前状态：开着、合了、还是关了；',
  '4. 复现与验证素材：仓库里有没有对应的测试用例。',
].join('\n');

function cardsOf(): readonly { key: string; payload: unknown }[] {
  const out: AgentEvent[] = [];
  const emit = withMemberCards((event) => out.push(event), 'preview', TEAM);
  emit(
    memberFrameOf(
      memberStartedEvent({
        member: 'Claude Code',
        workItemId: 'wi-1391874d',
        expert: 'local-claude-code',
        task: ASSIGNMENT,
        execution: { kind: 'local-cli', provider: 'claude' },
        project: PROJECT,
      }),
    ),
  );
  emit(
    memberFrameOf(
      memberStartedEvent({
        member: '复核',
        workItemId: 'wi-77ab04',
        expert: 'local-codex',
        task: '从代码侧定位 pptx 导入导出问题的根因与修复面',
        execution: { kind: 'local-cli', provider: 'codex' },
        project: PROJECT,
      }),
    ),
  );
  emit(
    memberFrameOf(
      memberStartedEvent({
        member: '勘察',
        workItemId: 'wi-2c1f',
        expert: 'local-codex',
        task: '把两条线索交叉验证一遍',
        execution: { kind: 'local-cli', provider: 'codex' },
        project: PROJECT,
      }),
    ),
  );
  /*
   * 执行导轨（B1）：外部运行时交回的段落，与初稿那一页（`said(...)`）同一组话、同一个顺序，
   * 经本插件真实的折叠出口并进卡里。
   */
  const said = (member: string, workItemId: string, id: string, text: string): void => {
    emit(
      memberActivityFrameOf({
        member,
        workItemId,
        entry: { kind: 'text', id, text, replace: true, done: true },
      }),
    );
  };
  said('Claude Code', 'wi-1391874d', 'm1:a', '我先定位 nslide 仓库，再收集 PR294 的事实。');
  said(
    'Claude Code',
    'wi-1391874d',
    'm1:b',
    '远端拿不到 PR 描述，改以本地 git 为准，并逐条标出来源。',
  );
  said('Claude Code', 'wi-1391874d', 'm1:c', '导入侧的 `inheritLayout` 在这一版被打开了。');
  said('复核', 'wi-77ab04', 'm2:a', '先把导入与导出共用的那份模型摸清楚，再判断修复面。');
  emit(
    memberFrameOf(
      memberReportEvent({
        member: '复核',
        workItemId: 'wi-77ab04',
        status: 'completed',
        summary: [
          '**修复面：三处，互相耦合**',
          '',
          '- 导入侧打开 `inheritLayout` 之后，母版占位符不再被摊平；',
          '- 导出侧仍按摊平后的形状序列化，同一份模型两条路径不一致；',
          '- 两侧共用 `deck-model.ts`，改动必须同批落地。',
        ].join('\n'),
      }),
    ),
  );
  said('勘察', 'wi-2c1f', 'm3:a', '在准备交叉验证的样本。');
  emit(
    memberFrameOf(
      memberStatusEvent({
        member: '勘察',
        workItemId: 'wi-2c1f',
        status: 'failed',
        reason: 'Codex 在第 9 步退出，退出码 1：error: unable to read ~/.codex/auth.json',
      }),
    ),
  );
  const latest = new Map<string, unknown>();
  for (const event of out) {
    const raw = event as { unknownType?: string; payload?: { display?: Record<string, unknown> } };
    const display = raw.payload?.display;
    if (raw.unknownType === MEMBER_CARD_EVENT && display !== undefined) {
      latest.set(String(display.key), (display.instance as { payload: unknown }).payload);
    }
  }
  return [...latest].map(([key, payload]) => ({ key, payload }));
}

const SQUAD = {
  kind: 'group',
  provider: '@topos/plugin-team',
  id: TEAM,
  lead: 'lead',
  displayName: '演示文稿修复小队',
  members: ['lead', 'Claude Code', '复核', '勘察'],
  people: {
    lead: { displayName: '主理人', profession: '协调与验收', role: 'leader' },
    'Claude Code': { displayName: 'Claude Code', profession: '事实核查' },
    复核: { displayName: '复核', profession: '代码侧定位' },
    勘察: { displayName: '勘察', profession: '交叉验证' },
  },
};

const TREE = [
  {
    id: 'wi-1391874d',
    title: '查清 PR294 的事实面貌',
    status: 'in_progress',
    scope: 'session',
    assignee: 'topos.team.member',
    assigneeRef: 'Claude Code',
  },
  {
    id: 'wi-77ab04',
    title: '定位 pptx 导入导出问题的根因与修复面',
    status: 'done',
    scope: 'session',
    assignee: 'topos.team.member',
    assigneeRef: '复核',
  },
  {
    id: 'wi-2c1f',
    title: '把两条线索交叉验证一遍',
    status: 'failed',
    scope: 'session',
    assignee: 'topos.team.member',
    assigneeRef: '勘察',
    dependsOn: ['wi-1391874d', 'wi-77ab04'],
  },
];

const BOARD = {
  entries: [
    {
      seq: 1,
      by: 'lead',
      topic: 'plan',
      content: '两条线同时办：一条查事实，一条从代码侧判修复面。',
      at: 1_755_398_000_000,
    },
  ],
  cursor: {},
};

function client(): PluginSurfaceClient {
  const instances = cardsOf();
  const collapsed: Record<string, boolean> = {};
  return {
    async call(method, params) {
      if (method === 'conversation.current') {
        return { sessionId: 'preview', pulse: 1, summon: { provider: SQUAD.provider, id: TEAM } };
      }
      if (method === 'catalog.read' && params?.kind === 'summons') {
        return { items: [SQUAD] };
      }
      if (method === 'appearance.tokens') {
        return { appearance: { scheme, typeSize: TYPE_SIZE } };
      }
      if (method === 'conversation.reveal') {
        return { revealed: true };
      }
      throw new Error(`预览替身不认 ${method}`);
    },
    async callControl(method, params) {
      if (method === 'team.cards.collapse.read') {
        return { ...collapsed };
      }
      if (method === 'team.cards.collapse.write') {
        collapsed[String(params?.cardId)] = params?.collapsed === true;
        return { saved: true };
      }
      if (method === 'team.cards.board') {
        // 与初稿那一屏同一份：黑板上还没有留言。
        return { entries: [], cursor: {}, owned: ['wi-1391874d', 'wi-77ab04', 'wi-2c1f'] };
      }
      if (method === 'team.activity.read') {
        return { tree: TREE, board: BOARD };
      }
      throw new Error(`预览替身不认 ${method}`);
    },
    subscribe: () => () => undefined,
    report: async () => undefined,
    onInstances(listener) {
      listener(instances);
      return () => undefined;
    },
    close: () => undefined,
  };
}

const element = document.querySelector<HTMLElement>('#root');
if (element !== null) {
  /*
   * `?smoothing=off`：与迁移前那页预览（没有外观设置、字体平滑取浏览器缺省）同一档，供逐像素对照；
   * 缺省按产品缺省开着。
   */
  const appearance = {
    scheme,
    typeSize: TYPE_SIZE,
    ...(query.get('smoothing') === 'off' ? { fontSmoothing: false } : {}),
  } as const;
  paintSurfaceRoot(document.documentElement, appearance);
  document.body.style.background = 'hsl(var(--background))';
  element.dataset['previewView'] = view;
  const surfaceClient = client();
  let root = createRoot(element);
  const paint = () =>
    root.render(
      view === 'cards' ? (
        <MemberCardsApp client={surfaceClient} appearance={appearance} />
      ) : (
        <TeamActivitySurface client={surfaceClient} appearance={appearance} root={element} />
      ),
    );
  paint();
  (window as Window & { remountCards?: () => void }).remountCards = () => {
    root.unmount();
    root = createRoot(element);
    paint();
  };
}
