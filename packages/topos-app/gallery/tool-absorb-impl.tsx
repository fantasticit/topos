/**
 * 「工具卡吸收」（design §23.9 子节，S-APP-10）的**实现验收**夹具：左列与初稿同一份现状工具卡；
 * 右列不再手摆行，而是把实时线上的帧序（`tool.started` → 带 owner 的展示回执 → `tool.progress`
 * → `tool.finished` → owner 的同键吸收卡）喂给真实的 `applyFrame`，再由 `TranscriptPane` 的
 * `surfaceRows` 现场算吸收。吸收卡的字段与工作项 owner 的 `toolCardDisplayOf` 逐字同构
 * （由该包用例钉住）。末尾多一次回查不到标题的 `tasklist_query`：owner 不发卡，原工具卡照常。
 * `?scheme=light|dark`，`?narrow=1` 切 390px。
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

const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
const narrow = params.get('narrow') === '1';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const IDENTITY = { title: '任务列表', icon: 'list-checks', tone: 'green' };
const CALLS = [
  {
    id: 'u1',
    name: 'tasklist_update',
    input: { id: 'w-2', status: 'in_progress' },
    summary: '核对三份发布说明的版本号 → 运行中',
    output: '已更新 #w-2',
  },
  {
    id: 'v1',
    name: 'tasklist_waive',
    input: { id: 'w-5', constraint: 'required', reason: '上游已永久失败' },
    summary: '在 Windows 上复跑安装流程',
    output: '已豁免 #w-5 的 required 约束',
  },
  {
    id: 'q1',
    name: 'tasklist_query',
    input: { status: 'blocked' },
    summary: '受阻',
    output: '#w-3 [blocked/session] 复核安装包签名',
  },
] as const;

const BEFORE: readonly GuiRow[] = CALLS.map((call) =>
  row('tool', {
    id: `tool-${call.id}`,
    callId: call.id,
    name: call.name,
    summary: call.summary,
    argsText: JSON.stringify(call.input, null, 2),
    preview: call.output,
    uiPresentation: IDENTITY,
  }),
);

const OWNER = '@fixture/task-list';
const CARD = pluginEventType(OWNER, 'tool-card');
const RUN = 'run-preview';
const MISSING = {
  id: 'q2',
  name: 'tasklist_query',
  input: { id: 'w-9' },
  output: '（无匹配的工作项）',
};

function callEvents(call: {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
  readonly output: string;
}): readonly AgentEvent[] {
  return [
    { type: 'tool.started', callId: call.id, kind: 'other', name: call.name, input: call.input },
    toolPresentationReceiptEvent({ callId: call.id, uiPresentation: IDENTITY, owner: OWNER }),
    { type: 'tool.progress', callId: call.id, text: call.output },
    { type: 'tool.finished', callId: call.id, kind: 'other', name: call.name, status: 'ok' },
  ] as readonly AgentEvent[];
}

const EVENTS: readonly AgentEvent[] = [
  ...CALLS.flatMap((call) => [
    ...callEvents(call),
    unknownAgentEvent(CARD, {
      type: CARD,
      display: {
        ...IDENTITY,
        key: `tool:${call.id}`,
        absorbsToolCallId: call.id,
        summary: call.summary,
        initiallyExpanded: false,
        blocks: [{ kind: 'text', text: call.output, format: 'plain' }],
      },
    }),
  ]),
  ...callEvents(MISSING),
];

const AFTER: readonly GuiRow[] = EVENTS.map(
  (event, index) =>
    ({
      v: 2,
      runId: RUN,
      seq: index + 1,
      ts: index + 1,
      kind: 'event',
      event,
    }) as unknown as ServerFrame,
).reduce(applyFrame, emptyTranscript()).rows;

function Draft() {
  const width = narrow ? 358 : 560;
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
        <div data-capture="before" style={{ width }}>
          <Pane rows={BEFORE} />
        </div>
        <div data-capture="after" style={{ width }}>
          <Pane rows={AFTER} />
        </div>
      </div>
    </ConfigProvider>
  );
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<Draft />);
}
