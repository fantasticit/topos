/**
 * S-APP-18（design §23.17 子节）的**实现验收**夹具。左列与初稿同一份现状；右列不再模拟：
 *
 *  - 历史卡带真实的卡级 `status`（不再借活动摘要模拟色调）；
 *  - 工具卡把实时线上的帧序（`tool.started` → 带 owner 的展示回执 → `tool.progress` →
 *    `tool.finished` → owner 的同键吸收卡）喂给真实 `applyFrame`，由 `TranscriptPane` 现场算吸收；
 *    吸收卡字段与派生运行 owner 的 `toolCardDisplayOf` 逐字同构（由该包用例钉住）。展开那一组的吸收卡
 *    改成初始展开，只为截出展开态。末尾多一次点了认不出的标识的等待：owner 不发卡，原工具卡照常。
 *
 * 中性合成插件、不连宿主；`?part=history|tools`、`?scheme=light|dark`、`?narrow=1`。
 */
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import {
  toolPresentationReceiptEvent,
  unknownAgentEvent,
  type AgentEvent,
  type ServerFrame,
} from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';

import { row } from './fixtures.js';
import { Pane } from './pane.js';
import { displayRows, PREVIEW_AGENT_KIND } from './plugin-cards.js';

const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
const narrow = params.get('narrow') === '1';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const OWNER = '@fixture/delegate';

const HISTORY = [
  { key: 'h1', title: '课题研究员', seed: 'researcher', status: 'done', state: '已完成' },
  { key: 'h2', title: 'debugger', seed: 'debugger', status: 'failed', state: '失败' },
  { key: 'h3', title: 'sre-oncall', seed: 'sre-oncall', status: 'stopped', state: '已中断' },
] as const;

function historyRows(target: boolean): readonly GuiRow[] {
  return displayRows(
    HISTORY.map((one) => ({
      owner: OWNER,
      local: 'report',
      display: {
        title: one.title,
        avatar: { seed: one.seed },
        tag: PREVIEW_AGENT_KIND,
        state: one.state,
        key: one.key,
        initiallyExpanded: false,
        blocks: [{ kind: 'text', text: '（进模型上下文的报告全文）', format: 'markdown' }],
        ...(target ? { status: one.status } : {}),
      },
    })),
  );
}

const DISPATCH = { title: '派出 Agent', icon: 'users-round', tone: 'violet' };
const AWAIT = { title: '等待 Agent', icon: 'hourglass', tone: 'violet' };

const CALLS = [
  {
    id: 'c1',
    identity: DISPATCH,
    input: { expert: 'researcher', task: '调研三家供应商的发布节奏\n只看公开资料' },
    summary: '课题研究员 · 调研三家供应商的发布节奏',
    output: '已起执行者 #sa-1（专家 researcher）。它的报告完成后会自己出现在你的上下文里。',
  },
  {
    id: 'c2',
    identity: AWAIT,
    input: { id: 'sa-1' },
    summary: '课题研究员',
    output: '1 个执行者已收尾（sa-1）。它们的结论在下一步开头给你。',
  },
] as const;

function toolRows(open: boolean): readonly GuiRow[] {
  return CALLS.map((call) =>
    row('tool', {
      id: `tool-${call.id}${open ? '-open' : ''}`,
      callId: call.id,
      name: 'fixture_tool',
      summary: call.summary,
      argsText: JSON.stringify(call.input, null, 2),
      preview: call.output,
      uiPresentation: call.identity,
      frozen: !open,
    }),
  );
}

const CARD = pluginEventType(OWNER, 'tool-card');

function callEvents(call: {
  readonly id: string;
  readonly identity: object;
  readonly input: unknown;
  readonly output: string;
}): readonly AgentEvent[] {
  return [
    {
      type: 'tool.started',
      callId: call.id,
      kind: 'other',
      name: 'fixture_tool',
      input: call.input,
    },
    toolPresentationReceiptEvent({
      callId: call.id,
      uiPresentation: call.identity as never,
      owner: OWNER,
    }),
    { type: 'tool.progress', callId: call.id, text: call.output },
    { type: 'tool.finished', callId: call.id, kind: 'other', name: 'fixture_tool', status: 'ok' },
  ] as readonly AgentEvent[];
}

function absorbedEvents(suffix: string, open: boolean): readonly AgentEvent[] {
  return CALLS.flatMap((raw) => {
    const call = { ...raw, id: `${raw.id}${suffix}` };
    return [
      ...callEvents(call),
      unknownAgentEvent(CARD, {
        type: CARD,
        display: {
          ...call.identity,
          key: `tool:${call.id}`,
          absorbsToolCallId: call.id,
          summary: call.summary,
          initiallyExpanded: open,
          blocks: [
            { kind: 'text', text: JSON.stringify(call.input, null, 2), format: 'plain' },
            { kind: 'text', text: call.output, format: 'plain' },
          ],
        },
      }),
    ];
  });
}

const UNRESOLVED = {
  id: 'c9',
  identity: AWAIT,
  input: { id: '查无此人' },
  output: '1 个执行者已收尾（查无此人）。',
};

function afterToolRows(): readonly GuiRow[] {
  const events = [
    ...absorbedEvents('', false),
    ...absorbedEvents('-open', true),
    ...callEvents(UNRESOLVED),
  ];
  return events
    .map(
      (event, index) =>
        ({
          v: 2,
          runId: 'run-preview',
          seq: index + 1,
          ts: index + 1,
          kind: 'event',
          event,
        }) as unknown as ServerFrame,
    )
    .reduce(applyFrame, emptyTranscript()).rows;
}

function Column(props: { capture: 'before' | 'after'; history: boolean }) {
  const target = props.capture === 'after';
  const toolsOf = (): readonly GuiRow[] =>
    target ? afterToolRows() : [...toolRows(false), ...toolRows(true)];
  const rows = props.history ? historyRows(target) : toolsOf();
  return (
    <div data-capture={props.capture} style={{ width: narrow ? 358 : 560 }}>
      <Pane rows={rows} />
    </div>
  );
}

function Impl() {
  const history = params.get('part') !== 'tools';
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <div
        style={{
          display: 'flex',
          flexDirection: narrow ? 'column' : 'row',
          gap: 24,
          padding: narrow ? 16 : 24,
        }}
      >
        <Column capture="before" history={history} />
        <Column capture="after" history={history} />
      </div>
    </ConfigProvider>
  );
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<Impl />);
}
