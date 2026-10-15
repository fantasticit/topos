import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

import {
  BASH_OUTPUT,
  GREP_OUTPUT,
  MARKDOWN_BODY,
  READ_OUTPUT,
  AGENT_REPORT,
  THINK_BODY,
  row,
} from './fixtures.js';
import { Pane, type Section } from './pane.js';
import { previewAgentRows } from './plugin-cards.js';

const TOOL_ROWS: readonly GuiRow[] = [
  row('tool', { id: 'c-read', callId: 'c-read', name: 'Read', preview: READ_OUTPUT }),
  row('tool', {
    id: 'c-read-open',
    callId: 'c-read-open',
    name: 'Read',
    preview: READ_OUTPUT,
    frozen: false,
  }),
  row('tool', {
    id: 'c-bash',
    callId: 'c-bash',
    name: 'Bash',
    detailKind: 'plain',
    preview: BASH_OUTPUT,
    frozen: false,
  }),
  row('tool', {
    id: 'c-grep',
    callId: 'c-grep',
    name: 'Grep',
    detailKind: 'plain',
    preview: GREP_OUTPUT,
    frozen: false,
  }),
  row('tool', { id: 'c-work', callId: 'c-work', name: 'tasklist_update', preview: '' }),
  row('tool', {
    id: 'c-write',
    callId: 'c-write',
    name: 'Write',
    preview: '',
    argBytes: 12_000,
    frozen: false,
  }),
  row('tool', {
    id: 'c-remote',
    callId: 'c-remote',
    name: 'remote__github__create_issue',
    preview: '{"number":42,"url":"127.0.0.1:8443/issues/42"}',
  }),
];

/** 转录里的行卡：用户、助手、思考、工具、执行者卡、流程。 */
export function rowSections(): readonly Section[] {
  return [
    {
      no: '01',
      id: 'user',
      title: '用户消息',
      note: (
        <>
          右对齐气泡（<code>.userBubble</code>，宽度上限 72%）。正文过 <code>UserMessage</code>
          ：认出
          <code>@file&#123;&#125;</code> 就走只读 tiptap 渲染 mention 芯片，认出 历史引用先 hydrate
          成通用 mention 芯片；认不出时直接显示原字符串。
        </>
      ),
      stages: [
        {
          node: (
            <Pane
              rows={[
                row('text', {
                  id: 'u1',
                  role: 'user',
                  text: '把 app 里所有消息卡片渲染一份出来，我要逐个看空态和错误态。',
                }),
                row('text', {
                  id: 'u2',
                  role: 'user',
                  text: '@file{art-1|review-transcript.md} 第三节那条裁决还成立吗？顺便听听 @expert{code-reviewer} 的意见。',
                }),
                row('text', {
                  id: 'u3',
                  role: 'user',
                  text: '/systematic-debugging 先复现那条 flaky，再动手',
                }),
                row('text', {
                  id: 'u4',
                  role: 'user',
                  text: '一句很长的话，用来看气泡在 72% 宽度上限处怎么折行——它不该顶到转录容器的右边，也不该把 mention 芯片挤成两截，尤其是在暗色下那圈 muted 底色几乎与卡片同色的时候。',
                }),
              ]}
            />
          ),
        },
      ],
    },
    {
      no: '02',
      id: 'assistant-head',
      title: '助手抬头 · 五种状态',
      note: (
        <>
          头像 + 名字 + 一行状态。状态由会话相位算出，唯一的例外是插件卡的活动摘要还在跑
          （「执行者运行中」）——那一条看的是<b>行</b>而不是相位（父运行早就收尾了）。
        </>
      ),
      stages: [
        {
          label: 'phase=running',
          node: (
            <Pane phase="running" rows={[row('text', { id: 'a1', text: '正在读转录渲染层……' })]} />
          ),
        },
        {
          label: 'phase=needs-input',
          node: (
            <Pane
              phase="needs-input"
              rows={[row('text', { id: 'a2', text: '有一处要你拍板。' })]}
            />
          ),
        },
        {
          label: 'phase=error',
          node: (
            <Pane phase="error" rows={[row('text', { id: 'a3', text: '这次运行以失败收场。' })]} />
          ),
        },
        {
          label: 'phase=idle',
          node: <Pane rows={[row('text', { id: 'a4', text: '过完了，结论在下面。' })]} />,
        },
        {
          label: 'phase=idle，但还有插件卡的活动在跑',
          node: (
            <Pane
              rows={[
                row('text', { id: 'a5', text: '我这边没事干了，专家还在跑。' }),
                ...previewAgentRows([
                  {
                    key: 'sa-flying',
                    title: '课题研究员',
                    seed: 'researcher',
                    summary: '审查转录渲染层',
                    status: 'running',
                    statusLabel: '运行中',
                  },
                ]),
              ]}
            />
          ),
        },
      ],
    },
    {
      no: '03',
      id: 'assistant-body',
      title: '助手正文 · markdown',
      note: (
        <>
          走 Streamdown（<code>MarkdownBody</code>），代码围栏换成仓库自己的 <code>pre</code>。
          定稿的行是 static，未定稿的是 streaming + 打字动画。末尾那枚复制按钮挂在整个 turn 上。
        </>
      ),
      stages: [{ node: <Pane rows={[row('text', { id: 'md1', text: MARKDOWN_BODY })]} /> }],
    },
    {
      no: '04',
      id: 'think',
      title: '思考卡',
      note: (
        <>
          标题恒为「思考」，整段思考归内容区——否则折叠头就成了一堵墙。未定稿默认展开，定稿默认
          收起（下面第二张）。
        </>
      ),
      stages: [
        {
          node: (
            <Pane
              rows={[
                row('think', { id: 'th1', text: THINK_BODY, frozen: false }),
                row('think', { id: 'th2', text: THINK_BODY }),
              ]}
            />
          ),
        },
      ],
    },
    {
      no: '05',
      id: 'tool',
      title: '工具卡',
      note: (
        <>
          自上而下：定稿的读取文件（收起）、未定稿的读取文件（展开，markdown 详情）、执行命令与
          搜索内容（plain 等宽详情）、<code>tasklist_update</code>（无输出：静态头、没有箭头）、
          入参还在流式传输（「接收入参 11.7 KB」）、认不出的工具名原样显示。
          <b>图标按工具分色</b>（读蓝、写橙、命令紫、搜索青，认不出的走中性扳手）， 工具行本身不带
          status，所以没有状态文字。
        </>
      ),
      stages: [{ node: <Pane rows={TOOL_ROWS} /> }],
    },
    {
      no: '06',
      id: 'agent-card',
      title: '执行者卡（插件描述符）',
      note: (
        <>
          插件交出的键控卡：<code>avatar.seed</code> 由平台算头像与色调（内置专家显示中文名与
          自己的图标，用户自己写的按名字定色）；状态字色调随活动摘要的闭集状态；非正常收尾的原因 是{' '}
          <code>callout</code> 说明块。
        </>
      ),
      stages: [
        {
          node: (
            <Pane
              rows={previewAgentRows([
                {
                  key: 'sa-1',
                  title: '课题研究员',
                  seed: 'researcher',
                  summary: '审查 packages/topos-app 的转录渲染层，重点看空态与错误态。',
                  status: 'running',
                  statusLabel: '运行中',
                  body: '审查 packages/topos-app 的转录渲染层，重点看空态与错误态。',
                },
                {
                  key: 'sa-2',
                  title: '草稿审稿人',
                  seed: 'reviewer',
                  summary: '审完了。**转录层没有致命缺陷**，但有一笔欠账值得记：',
                  status: 'done',
                  statusLabel: '已完成',
                  body: AGENT_REPORT,
                },
                {
                  key: 'sa-3',
                  title: 'debugger',
                  seed: 'debugger',
                  summary: '第 3 轮复现那个偶发失败',
                  status: 'failed',
                  statusLabel: '失败',
                  reason: '超出轮数预算（30 轮）',
                },
                {
                  key: 'sa-4',
                  title: 'sre-oncall',
                  seed: 'sre-oncall',
                  summary: '用户自己写的专家：原样显示标识',
                  status: 'stopped',
                  statusLabel: '已中断',
                },
              ])}
            />
          ),
        },
      ],
    },
  ];
}
