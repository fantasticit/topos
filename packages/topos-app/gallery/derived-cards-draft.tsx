/**
 * 硬切 C5 后续两项（design §23.15「卡级状态与派出 / 等待吸收卡」，UX 初稿）的对照夹具：
 *
 *  - **历史卡状态字色调**：左列是现状（历史卡不带活动摘要，状态字落缺省色），右列是目标（卡级
 *    `status` 决定色调，与实时卡同一套）。草图里右列用同值的活动摘要模拟色调——两者着色规则相同；
 *    实现走卡级 `status`，不进活动面板。
 *  - **派出 / 等待两张工具卡**：左列是现状工具卡（摘要由平台摘要表算出），右列是目标——owner 发的
 *    同键吸收卡，外观取工具 manifest 的同一份身份，正文先是派出时的入参、再是工具结果。各画收起与
 *    展开两态。
 *
 * 只渲染真实组件、不连宿主、中性合成插件；`?scheme=light|dark`，`?narrow=1` 切 390px。
 */
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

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
        // 草图：同值活动摘要模拟卡级 status 的着色（实现走卡级 status）。
        ...(target ? { activity: { kindLabel: PREVIEW_AGENT_KIND, status: one.status } } : {}),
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

function absorbRows(open: boolean): readonly GuiRow[] {
  return displayRows(
    CALLS.map((call) => ({
      owner: OWNER,
      local: 'tool-card',
      display: {
        ...call.identity,
        key: `tool:${call.id}${open ? '-open' : ''}`,
        summary: call.summary,
        initiallyExpanded: open,
        blocks: [
          { kind: 'text', text: JSON.stringify(call.input, null, 2), format: 'plain' },
          { kind: 'text', text: call.output, format: 'plain' },
        ],
      },
    })),
  );
}

function Column(props: { capture: string; history: boolean; children?: never }) {
  const target = props.capture === 'after';
  return (
    <div data-capture={props.capture} style={{ width: narrow ? 358 : 560 }}>
      <Pane
        rows={
          props.history
            ? historyRows(target)
            : [
                ...(target ? absorbRows(false) : toolRows(false)),
                ...(target ? absorbRows(true) : toolRows(true)),
              ]
        }
      />
    </div>
  );
}

function Draft() {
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
  createRoot(root).render(<Draft />);
}
