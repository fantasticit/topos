/**
 * 「工具卡吸收」（design §23.9 子节，S-APP-10）的对照夹具：左列是现状的工作项工具卡
 * （摘要「标题 → 中文状态」由当时 App 的摘要表算出），右列是迁移后由 owner 发的同键吸收卡。
 * 只渲染真实组件、不连宿主；`?scheme=light|dark`，`?narrow=1` 切 390px。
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
import { displayRows } from './plugin-cards.js';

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

const AFTER: readonly GuiRow[] = displayRows(
  CALLS.map((call) => ({
    owner: '@fixture/task-list',
    local: 'tool-card',
    display: {
      ...IDENTITY,
      key: `tool:${call.id}`,
      absorbsToolCallId: call.id,
      summary: call.summary,
      initiallyExpanded: false,
      blocks: [{ kind: 'text', text: call.output, format: 'plain' }],
    },
  })),
);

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
