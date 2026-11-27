/**
 * 实时卡实例（S-APP-19，design §23.22）的**新增可见态**初稿夹具。
 *
 * 实时卡实例的正常态由 owner 的 `transcript-card` 界面画，目标是与现状截图等价（现状基线另由
 * owner 的预览截取）；这一页只画平台新增的三态：
 *
 *  - `loading`：界面还没上报高度——一组静态占位条占住上次高度（首次 96px），无旋转图标；
 *  - `failed`：界面打开失败——一行三段式说明 +「重新加载」，下面按帧里随附的描述符画简要卡；
 *  - `disabled`：所属插件已停用——一行说明 +「前往「插件」页」，同样落到简要卡。
 *
 * 只渲染真实组件、不连宿主、中性合成插件；`?scheme=light|dark`，`?narrow=1` 切 390px。
 */
import {
  RotateCw as ArrowClockwise,
  PlugZap as PlugsConnected,
  TriangleAlert as Warning,
} from '@topos/ui/icons.js';
import { Button, ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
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
const CARD_TITLE = '示例卡片';

const LEAD: readonly GuiRow[] = [
  row('text', {
    id: 'lead-1',
    runId: 'run-preview',
    text: '这件事拆成两条线同时办：一条查事实，一条从代码侧判修复面。',
  }),
];

/** 帧里随附的简要描述符：插件停用或界面打不开时平台按它画通用卡。 */
const FALLBACK = displayRows([
  {
    owner: OWNER,
    local: 'card',
    display: {
      title: '示例助手',
      avatar: { seed: 'local-expert-a' },
      tag: '本机 · 示例助手',
      summary: '查清 PR294 的事实面貌：要解决什么问题、改了什么、当前状态',
      state: '运行中',
      status: 'running',
      key: 'm1',
    },
  },
  {
    owner: OWNER,
    local: 'card',
    display: {
      title: '复核',
      avatar: { seed: 'local-expert-b' },
      tag: '本机 · 示例助手B',
      summary: '从代码侧定位 pptx 导入导出问题的根因与修复面',
      state: '已完成',
      status: 'done',
      key: 'm2',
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
      avatar: { seed: 'local-expert-c' },
      tag: '本机 · 示例助手B',
      summary: '把两条线索交叉验证一遍',
      state: '失败',
      status: 'failed',
      key: 'm3',
      initiallyExpanded: true,
      blocks: [
        {
          kind: 'text',
          format: 'callout',
          text: '该助手在第 9 步退出，退出码 1：error: unable to read ~/.agent/auth.json',
        },
      ],
    },
  },
]);

function Loading() {
  return (
    <div className="draft-instance" data-instance-state="loading" style={{ height: 96 }}>
      <div className="draft-skeleton" role="status">
        <i />
        <i />
        <i />
        <span className="draft-sr">正在载入「{CARD_TITLE}」</span>
      </div>
    </div>
  );
}

function Notice(props: { state: 'failed' | 'disabled' }) {
  const failed = props.state === 'failed';
  return (
    <div className="draft-notice" data-instance-state={props.state} role="status">
      {failed ? (
        <Warning aria-hidden="true" size={14} />
      ) : (
        <PlugsConnected aria-hidden="true" size={14} />
      )}
      <span>
        {failed
          ? `「${CARD_TITLE}」未能加载，以下为简要信息。其余内容不受影响。`
          : `「${CARD_TITLE}」所属插件已停用，以下为简要信息。`}
      </span>
      <Button type="link" size="small" htmlType="button" className="draft-link">
        {failed ? (
          <>
            <ArrowClockwise aria-hidden="true" size={13} /> 重新加载
          </>
        ) : (
          '前往「插件」页'
        )}
      </Button>
    </div>
  );
}

function Stage(props: { capture: string; title: string; children: React.ReactNode }) {
  return (
    <section className="draft-stage" data-capture={props.capture}>
      <h2>{props.title}</h2>
      <div style={{ width: narrow ? 358 : 760 }}>{props.children}</div>
    </section>
  );
}

function Draft() {
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <div className="draft-board" data-narrow={narrow ? 'true' : undefined}>
        <Stage capture="loading" title="S-APP-19b 载入中">
          <div className="draft-lead">
            <Pane rows={LEAD} />
          </div>
          <Loading />
        </Stage>
        <Stage capture="failed" title="S-APP-19c 界面未能加载">
          <div className="draft-lead">
            <Pane rows={LEAD} />
          </div>
          <Notice state="failed" />
          <div className="draft-cont">
            <Pane rows={FALLBACK} />
          </div>
        </Stage>
        <Stage capture="disabled" title="S-APP-19d 所属插件已停用">
          <div className="draft-lead">
            <Pane rows={LEAD} />
          </div>
          <Notice state="disabled" />
          <div className="draft-cont">
            <Pane rows={FALLBACK} />
          </div>
        </Stage>
      </div>
    </ConfigProvider>
  );
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<Draft />);
}
