/**
 * 实时卡实例（S-APP-19，design §23.21）平台三态的**实现真身**：真 `TranscriptPane` + 真
 * `LiveInstanceGroup`，端口按每一档造（载入中：界面不上报；未能加载：界面报失败；所属插件已停用）。
 * 与 `live-card-draft` 同一组夹具，供初稿对照验收。中性合成插件；`?scheme=dark`、`?narrow=1`。
 */
import { ConfigProvider } from 'antd';
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import {
  LiveInstanceProvider,
  type LiveInstancePort,
  type LiveInstanceRenderInput,
} from '@/features/conversation/ui/transcript/live-instance-context.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';
import '@/shared/theme/ui-material.css';

import { row } from './fixtures.js';
import { Pane } from './pane.js';
import { displayRows } from './plugin-cards.js';
import './live-card-draft.css';

const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
const narrow = params.get('narrow') === '1';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const OWNER = '@fixture/roster';
const CARD_TITLE = '成员卡片';

const LEAD: readonly GuiRow[] = [
  row('text', {
    id: 'lead-1',
    runId: 'run-preview',
    text: '这件事拆成两条线同时办：一条查事实，一条从代码侧判修复面。',
  }),
];

/** 帧里随附的简要描述符：插件停用或界面打不开时平台按它画通用卡。 */
const ROWS = [
  {
    owner: OWNER,
    local: 'card',
    display: {
      title: 'Claude Code',
      avatar: { seed: 'local-claude-code' },
      tag: '本机 · Claude Code',
      summary: '查清 PR294 的事实面貌：要解决什么问题、改了什么、当前状态',
      state: '运行中',
      status: 'running',
      key: 'm1',
      instance: { surface: 'cards', group: 'g', payload: { key: 'm1' } },
    },
  },
  {
    owner: OWNER,
    local: 'card',
    display: {
      title: '复核',
      avatar: { seed: 'local-codex' },
      tag: '本机 · Codex',
      summary: '从代码侧定位 pptx 导入导出问题的根因与修复面',
      state: '已完成',
      status: 'done',
      key: 'm2',
      instance: { surface: 'cards', group: 'g', payload: { key: 'm2' } },
      initiallyExpanded: true,
      blocks: [
        {
          kind: 'text',
          format: 'markdown',
          text: '**修复面：三处，互相耦合**\n\n- 导入侧打开 `inheritLayout` 之后，母版占位符不再被摊平；\n- 两侧共用 `deck-model.ts`，改动必须同批落地。',
        },
      ],
    },
  },
  {
    owner: OWNER,
    local: 'card',
    display: {
      title: '勘察',
      avatar: { seed: 'local-codex-2' },
      tag: '本机 · Codex',
      summary: '把两条线索交叉验证一遍',
      state: '失败',
      status: 'failed',
      key: 'm3',
      instance: { surface: 'cards', group: 'g', payload: { key: 'm3' } },
      initiallyExpanded: true,
      blocks: [
        {
          kind: 'text',
          format: 'callout',
          text: 'Codex 在第 9 步退出，退出码 1：error: unable to read ~/.codex/auth.json',
        },
      ],
    },
  },
] as const;

const TRANSCRIPT: readonly GuiRow[] = [...LEAD, ...displayRows(ROWS)];

/** 界面一挂上就报失败（演「未能加载」）。 */
function Failing(props: { input: LiveInstanceRenderInput }) {
  const { onFailure } = props.input;
  useEffect(() => {
    onFailure();
  }, [onFailure]);
  return null;
}

function portOf(state: 'loading' | 'failed' | 'disabled'): LiveInstancePort {
  return {
    stateOf: () =>
      state === 'disabled'
        ? { kind: 'disabled', title: CARD_TITLE }
        : { kind: 'available', title: CARD_TITLE },
    render: (input) => (state === 'failed' ? <Failing input={input} /> : null),
    onManagePlugins: () => undefined,
  };
}

function Stage(props: { state: 'loading' | 'failed' | 'disabled'; title: string }) {
  return (
    <section className="draft-stage" data-capture={props.state}>
      <h2>{props.title}</h2>
      <div style={{ width: narrow ? 358 : 760 }}>
        <LiveInstanceProvider port={portOf(props.state)}>
          <Pane rows={TRANSCRIPT} />
        </LiveInstanceProvider>
      </div>
    </section>
  );
}

function Impl() {
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <div className="draft-board" data-narrow={narrow ? 'true' : undefined}>
        <Stage state="loading" title="S-APP-19b 载入中（实现）" />
        <Stage state="failed" title="S-APP-19c 界面未能加载（实现）" />
        <Stage state="disabled" title="S-APP-19d 所属插件已停用（实现）" />
      </div>
    </ConfigProvider>
  );
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<Impl />);
}
