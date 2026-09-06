import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

import {
  BASH_OUTPUT,
  GREP_OUTPUT,
  MARKDOWN_BODY,
  READ_OUTPUT,
  SUBAGENT_REPORT,
  THINK_BODY,
  row,
} from './fixtures.js';
import { Pane, type Section } from './pane.js';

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
  row('tool', { id: 'c-work', callId: 'c-work', name: 'work_update', preview: '' }),
  row('tool', {
    id: 'c-write',
    callId: 'c-write',
    name: 'Write',
    preview: '',
    argBytes: 12_000,
    frozen: false,
  }),
  row('tool', {
    id: 'c-mcp',
    callId: 'c-mcp',
    name: 'mcp__github__create_issue',
    preview: '{"number":42,"url":"127.0.0.1:8443/issues/42"}',
  }),
];

/** 转录里的行卡：用户、助手、思考、工具、子代理、流程。 */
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
          <code>@file&#123;&#125;</code> 就走只读 tiptap 渲染 mention 芯片，认出{' '}
          <code>/技能名</code>先 hydrate 成一枚 skill 芯片；都认不出时直接吐字符串。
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
          头像 + 名字 + 一行状态。状态由会话相位算出，唯一的例外是<code>子代理运行中</code>——
          那一条看的是<b>行</b>而不是相位（父运行早就收尾了）。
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
          label: 'phase=idle，但还有子代理在飞',
          node: (
            <Pane
              rows={[
                row('text', { id: 'a5', text: '我这边没事干了，专家还在跑。' }),
                row('subagent', {
                  id: 'sa-flying',
                  name: 'researcher',
                  preview: '审查转录渲染层',
                  status: 'running',
                  frozen: false,
                }),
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
          搜索内容（plain 等宽详情）、<code>work_update</code>（无输出：静态头、没有箭头）、
          入参还在流式传输（「接收入参 11.7 KB」）、认不出的工具名原样显示。
          <b>图标按工具分色</b>（读蓝、写橙、命令紫、搜索青，认不出的走中性扳手）， 工具行本身不带
          status，所以没有状态文字。
        </>
      ),
      stages: [{ node: <Pane rows={TOOL_ROWS} /> }],
    },
    {
      no: '06',
      id: 'subagent',
      title: '子代理卡',
      note: (
        <>
          <b>内置专家显示中文名与自己的图标</b>（调研员望远镜青、审阅员核对板蓝、核查员盾牌绿），
          用户自己写的原样显示标识、按名字定色。图标带一块弱底把它从工具流里拎出来；
          <code>data-parent</code> 让子代理缩进 20px；带 <code>locator</code> 的报告下面有
          「在资料库打开」。
        </>
      ),
      stages: [
        {
          node: (
            <Pane
              rows={[
                row('subagent', {
                  id: 'sa-1',
                  name: 'researcher',
                  preview: '审查 packages/topos-app 的转录渲染层，重点看空态与错误态。',
                  status: 'running',
                  frozen: false,
                }),
                row('subagent', {
                  id: 'sa-2',
                  name: 'reviewer',
                  preview: SUBAGENT_REPORT,
                  status: 'completed',
                  locator: 'blob://sha256-9f2c',
                  parentId: 'sa-1',
                }),
                row('subagent', {
                  id: 'sa-3',
                  name: 'debugger',
                  preview: '第 3 轮仍未复现，退出。',
                  status: 'failed',
                }),
                row('subagent', {
                  id: 'sa-4',
                  preview: '用户自己写的专家：原样显示标识',
                  name: 'sre-oncall',
                  status: 'interrupted',
                }),
              ]}
            />
          ),
        },
      ],
    },
    {
      no: '07',
      id: 'workflow',
      title: '流程卡',
      note: (
        <>
          带「流程」标签。<b>注意：全仓没有任何地方产生 kind 为 workflow 的行</b>——只有类型声明、
          这条渲染分支，以及 <code>work.focus</code> 里把它删掉的那一句。下面两张是手工构造的，
          线上看不到。而且 <code>detailBody</code> 对 workflow 恒返回空串，所以它永远不可展开。
        </>
      ),
      stages: [
        {
          node: (
            <Pane
              rows={[
                row('workflow', {
                  id: 'wf-1',
                  preview: 'release-check',
                  status: 'running',
                  frozen: false,
                }),
                row('workflow', { id: 'wf-2', preview: 'nightly-audit', status: 'done' }),
              ]}
            />
          ),
        },
      ],
    },
  ];
}
