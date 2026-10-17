import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

import { SESSION_FILES, row } from './fixtures.js';
import { Pane, type Section } from './pane.js';
import { previewRows } from './plugin-cards.js';

/**
 * 清单卡：插件交出的通用条目描述符（带闭集标记、标签与焦点）。owner 是中性的合成插件，
 * 形状与真实生产者同构（`plugin-cards.ts`）。
 */
const TASK_ROWS: readonly GuiRow[] = previewRows({
  cards: [
    {
      key: 'run:gallery',
      items: [
        { id: '1', label: '读一遍 transcript-model 的投影分支', mark: 'done', state: '已完成' },
        {
          id: '2',
          label: '把各类行的渲染路径列成矩阵',
          mark: 'running',
          state: '运行中',
          focused: true,
        },
        {
          id: '3',
          label: '变异检验：删掉 hasDetail 看红几条',
          mark: 'blocked',
          state: '受阻',
          tags: [
            { label: '派生运行', tone: 'violet' },
            { label: '等待审批', tone: 'amber' },
          ],
        },
        {
          id: '4',
          label: '夜里跑一遍完整 e2e',
          mark: 'running',
          state: '运行中',
          tags: [{ label: '后台作业', tone: 'teal' }],
        },
        {
          id: '5',
          label: '确认要不要补一条 replay 接线用例',
          mark: 'blocked',
          state: '受阻',
          tags: [
            { label: '待处理', tone: 'amber' },
            { label: '待回复', tone: 'amber' },
          ],
        },
        { id: '6', label: '在 Windows 上复跑一遍命令工具', mark: 'failed', state: '失败' },
        { id: '7', label: '整理待确认的变更项', mark: 'pending', state: '待办' },
        { id: '8', label: '归档上一版的评审记录', mark: 'stopped', state: '已取消' },
      ],
    },
  ],
});

const REQUEST_ROWS: readonly GuiRow[] = [
  row('request', {
    id: 'req-1',
    requestType: 'permission',
    toolName: 'Bash',
    violationKind: 'network-egress',
    enforcedBy: 'policy',
  }),
  row('request', {
    id: 'req-2',
    requestType: 'permission',
    toolName: 'Write',
    violationKind: 'workspace-escape',
    enforcedBy: 'kernel',
  }),
  row('request', {
    id: 'req-3',
    requestType: 'permission',
    toolName: 'Bash',
    violationKind: 'network-egress',
    enforcedBy: 'policy',
  }),
  row('request', {
    id: 'req-4',
    requestType: 'input',
    preview: '这次要不要连带补一条 replay 接线用例？',
    choiceIds: ['keep', 'drop'],
  }),
  row('request', {
    id: 'req-5',
    requestType: 'input',
    preview: '这次要不要连带补一条 replay 接线用例？',
    choiceIds: ['keep', 'drop'],
  }),
  row('request', { id: 'req-6', requestType: 'input', preview: '要我顺手把 e2e 也跑一遍吗？' }),
  row('request', { id: 'req-7', requestType: 'unknown' }),
];

/** 清单卡、请求卡、提示、产物：转录里那几张"不是一句话"的卡。 */
export function cardSections(): readonly Section[] {
  return [
    {
      no: '07',
      id: 'tasks',
      title: '任务列表卡',
      note: (
        <>
          插件交出的<b>一张</b>
          清单卡（通用条目描述符），状态位是「已收场数/总数」。只要还有一项没收场
          就默认展开、卡头转圈。条目标记是闭集（已完成 / 运行中 / 待办 / 受阻 / 失败 /
          已停止），图形与
          色调由平台查表；至多两枚标签按序排在标题后。焦点项加粗并带色带，收场的标题淡下去。
        </>
      ),
      stages: [
        { label: '还有没干完的（展开）', node: <Pane rows={TASK_ROWS} /> },
        {
          label: '全部收尾（收起，3/3）',
          node: (
            <Pane
              rows={previewRows({
                cards: [
                  {
                    key: 'run:settled',
                    items: [
                      { id: 'a', label: '把各类行列成矩阵', mark: 'done', state: '已完成' },
                      { id: 'b', label: '跑一遍变异检验', mark: 'done', state: '已完成' },
                      {
                        id: 'c',
                        label: '写进 change 的已知口子',
                        mark: 'stopped',
                        state: '已取消',
                      },
                    ],
                  },
                ],
              })}
            />
          ),
        },
      ],
    },
    {
      no: '08',
      id: 'request',
      title: '请求卡 · 独立成行',
      note: (
        <>
          <b>只读</b>——真正的按钮在输入区，不在卡里。未决时不画结论行（那一刻还没有结论）。
          自上而下：策略拦截待批、内核拦截待批、已拒绝、提问待答、已作答、无法应答、认不出的请求类型。
          <code>ask_user</code> 按协议没有 <code>callId</code>，因此永远独立成行。
        </>
      ),
      stages: [
        {
          node: (
            <Pane
              pending={['req-1', 'req-2', 'req-4']}
              outcomes={{
                'req-3': 'rejected',
                'req-5': { status: 'answered', value: '一起补上 replay 接线用例' },
                'req-6': 'unavailable',
                'req-7': 'cancelled',
              }}
              rows={REQUEST_ROWS}
            />
          ),
        },
      ],
    },
    {
      no: '09',
      id: 'request-nested',
      title: '请求卡 · 挂在工具行下',
      note: (
        <>
          带 <code>callId</code> 的审批挂到同一次调用的工具行上，并且<b>不进折叠区</b>——详情收起来
          是收起，等人点的东西藏掉就点不到了。宿主行必须真的在屏幕上，否则挂不上去、请求整个消失。
        </>
      ),
      stages: [
        {
          node: (
            <Pane
              phase="needs-input"
              pending={['req-n1']}
              rows={[
                row('tool', {
                  id: 'c-bash-2',
                  callId: 'c-bash-2',
                  name: 'Bash',
                  detailKind: 'plain',
                  preview: '$ curl -s 127.0.0.1:8443/health',
                  frozen: false,
                }),
                row('request', {
                  id: 'req-n1',
                  requestType: 'permission',
                  callId: 'c-bash-2',
                  toolName: 'Bash',
                  violationKind: 'network-egress',
                  enforcedBy: 'policy',
                }),
              ]}
            />
          ),
        },
      ],
    },
    {
      no: '10',
      id: 'notice',
      title: '提示与报错',
      note: (
        <>
          <b>失败占一块，提示占一行。</b>两者都做成大块的下场实测过：几条重试提示把整屏正文挤没了。
          连着的同码提示合并成一条并带上次数（第 2、4 条）。<code>unknown</code> 是协议逃生舱——
          认不出的事件类型也要说出来。
        </>
      ),
      stages: [
        {
          node: (
            <Pane
              rows={[
                row('notice', {
                  id: 'n1',
                  status: 'error',
                  name: 'TOOL_EXECUTION_IMPOSSIBLE',
                  text: '这台机器没有沙箱后端，命令工具压根没跑起来（never-ran），这次运行必须终止。',
                }),
                row('notice', {
                  id: 'n2',
                  status: 'error',
                  name: 'MODEL_CALL_FAILED',
                  text: '模型调用连续失败。',
                  repeats: 3,
                }),
                row('notice', {
                  id: 'n3',
                  status: 'warn',
                  name: 'max_turns',
                  text: '这次运行没有做完（max_turns）。',
                }),
                row('notice', {
                  id: 'n4',
                  status: 'info',
                  name: 'MODEL_RETRY',
                  text: '模型调用失败，正在重试。',
                  repeats: 4,
                }),
                row('notice', { id: 'n5', status: 'info', text: '一条没有码的提示。' }),
                row('unknown', {
                  id: 'n6',
                  text: 'sandbox.reconfigured：认不出的事件类型，原样交给用户。',
                }),
              ]}
            />
          ),
        },
      ],
    },
    {
      no: '11',
      id: 'output-card',
      title: '产物卡',
      note: (
        <>
          只挂在<b>最后一个</b>助手块上，按「字节 + 去后缀名」去重（同一份东西常走两条发布路）。
          有产物时末尾追一个「查看所有会话文件」。
        </>
      ),
      stages: [
        {
          node: (
            <Pane
              files={SESSION_FILES}
              rows={[row('text', { id: 'ar1', text: '审完了，两份产物在下面。' })]}
            />
          ),
        },
      ],
    },
  ];
}
