import { Button } from 'antd';
import type { ReactNode } from 'react';

import type { SubagentLogPort } from '@/features/conversation/model/transcript/subagent-log.js';
import { summaryLineOf } from '@/features/conversation/model/transcript/tool-input.js';
import { formatBytes } from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ProcessShell } from '@/features/conversation/ui/transcript/ProcessShell.js';
import { SubagentLogEntry } from '@/features/conversation/ui/transcript/SubagentLogView.js';
import styles from '@/features/conversation/ui/transcript/process-card.module.css';
import {
  expertIdentityOf,
  firstNonEmpty,
  processIdentityOf,
  processTitle,
} from '@/shared/lib/agent-identity.js';
import {
  PROCESS_KIND_LABELS,
  defaultOpenOf,
  processState,
  toolDetailKindOf,
} from '@/shared/lib/process-names.js';
import { AgentAvatar } from '@/shared/ui/AgentAvatar.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

export function ProcessCard(props: {
  row: GuiRow;
  children?: ReactNode;
  onOpenLibrary?: (() => void) | undefined;
  /**
   * 回读子代理执行记录的口子。**不给即那个入口不出现**（没连上后台服务、还没有当前
   * 会话，或者这一行根本不是子代理）——摆一个点了只会说"读不到"的按钮，比不摆糟。
   */
  subagentLog?: SubagentLogPort | undefined;
}) {
  const row = props.row;
  const title = processTitle(row);
  const summary = processSummary(row);
  /*
   * 名字编不出来时，标题退到的**正是这枚标签的那个词**（`PROCESS_KIND_LABELS`）。
   * 那种时候标签就不再摆了——同一个词并排出现两次，读起来像两件事。
   */
  const kindTag = processTag(row);
  const tag = kindTag === title ? undefined : kindTag;
  return (
    <ProcessShell
      defaultOpen={defaultOpenOf(row)}
      title={title}
      icon={processIcon(row)}
      {...(tag === undefined ? {} : { tag })}
      {...(summary === undefined ? {} : { summary })}
      {...(row.status === undefined ? {} : { state: processState(row.status) })}
      /*
       * **回读入口跟着 `pinned` 走，不进折叠区。**
       *
       * `defaultOpenOf` 让跑着的卡展开、干完的卡收起，而这个入口最有用的时刻恰恰是
       * 后者——一份报告读着可疑，回头查它是怎么得出来的。放进折叠区的话，「已收尾」
       * 那一半等于不存在，且没有任何一处会报错。
       */
      pinned={
        <>
          {props.children}
          {row.kind === 'subagent' && props.subagentLog !== undefined ? (
            <SubagentLogEntry row={row} port={props.subagentLog} />
          ) : null}
        </>
      }
      expandable={hasDetail(row)}
      attrs={{
        'data-row': row.kind,
        // 色调只出档位名，色值在 tokens.css 里按亮暗两套定义。
        'data-tone': processIdentityOf(row).tone,
        'data-call-id': row.callId,
        'data-frozen': String(row.frozen),
        'data-preview': row.preview,
        'data-status': row.status,
        'data-parent': row.parentId,
        'data-locator': row.locator,
        'data-work-focus': row.focused === true ? 'true' : undefined,
        /*
         * 收场原因**原样挂在行上**，空串照挂。上游没说这个键时 React 干脆不写这个
         * 属性——"这次没有原因"与"原因是一句空话"因此在 DOM 上也分得开，而这正是
         * 「原因被谁悄悄丢了」这个问题唯一还答得出的地方。
         */
        'data-fail-reason': row.reason,
        /*
         * 活跃条目浮坞的锚点，**只给活跃四类里走这条渲染路径的两类**（`subagent` /
         * `workflow`；`task` 走 `TaskListCard`、`member` 走 `TeamBoard`，各自在自己
         * 那边挂）。`think` / `tool` 也走这张卡，但它们从不进面板，不必带这个属性。
         */
        'data-dock-target': dockTargetOf(row),
      }}
    >
      <FailureReason row={row} />
      <ProcessDetail row={row} />
      {row.locator === undefined ? null : (
        <Button
          type="link"
          size="small"
          className={styles.open ?? ''}
          data-open-library=""
          onClick={props.onOpenLibrary}
        >
          在我的文件打开
        </Button>
      )}
    </ProcessShell>
  );
}

/**
 * 请求卡片挂在工具行下面，但**不进折叠区**。
 *
 * 详情是记录，收起来正是收起的意思；而权限审批、向用户提问是**等着人点**的东西——
 * 一起藏掉，用户就点不到那个按钮了，界面上只剩一个收起的标题，没有任何东西说得出
 * 「这里有件事等着你」。
 *
 * 「有未决请求时工具行必然未 frozen 因而展开」挡不住这条：用户手动收起之后折叠
 * 状态就归他管了，后来的请求照样被藏。
 */

/**
 * 图标与色调都由**身份**给（`agent-identity.ts`）：读文件是蓝的、执行命令是紫的、
 * 派出去的专家各有各的颜色。此前四类事共用两个灰图标，一屏过程得逐条读字才分得清。
 */
function processIcon(row: GuiRow): ReactNode {
  /*
   * **派出去的那两类画脸，其余画图标。** 子代理行与团队成员行手里有 `expert`
   * （事件带来的专家名），按它去查那张表；查不到就是这一位没有头像，退回身份图标
   * ——与「这个包没有声明 avatar」走同一条降级，屏幕上不会多出一个破图。
   */
  return (
    <AgentAvatar
      fill
      {...(row.expert === undefined ? {} : { agent: row.expert })}
      icon={processIdentityOf(row).icon}
    />
  );
}

/**
 * 这一行**是哪一类事**。工具调用不标——那是转录里的缺省形态。
 *
 * 子代理必须标：它此前和一次普通工具调用长得完全一样，而两者根本不是一回事——
 * 子代理跑在别处、有自己的轮数预算、拿回来的是一份结论而不是中间过程。用户看着
 * 一屏灰字，没有任何东西告诉他"这里派出去了一个 agent"。
 */
function processTag(row: GuiRow): string | undefined {
  /*
   * 成员**必须与子代理标成两类**：两者跑起来长得像，但一个是一次性的上下文防火墙、
   * 结论直接回给父代理，另一个是团里的长期身份、受编排权约束、结论走黑板。用同一枚
   * 标签，用户就再也分不出屏幕上这一位是哪一种。
   *
   * 词从 `process-names.ts` 取：标题的退路用的是同一份，两处各写一遍必然漂移。
   */
  return PROCESS_KIND_LABELS[row.kind];
}

/**
 * 这一行该不该带活跃条目浮坞的锚点。**只有 `subagent` / `workflow`**——
 * `task` 走 `TaskListCard`、`member` 走 `TeamBoard`，各自在自己的行节点上挂，
 * 不经过这张卡；`think` / `tool` 不属于活跃四类，面板永远不会导航到它们。
 */
function dockTargetOf(row: GuiRow): string | undefined {
  return row.kind === 'subagent' || row.kind === 'workflow' ? row.id : undefined;
}

/**
 * 标题旁边那一行小字。
 *
 * 工具行来自入参摘要（`tool-input.ts`）；成员行是**它用的是谁的本事**——成员名回答
 * "团里的哪个位置"，专家回答"这个位置上用的是谁的本事"，缺了后者，一屏成员卡看不出
 * 各自的能力，而同一个专家本来就可以出现在两个位置上。
 */
function processSummary(row: GuiRow): string | undefined {
  /*
   * **子代理这一格此前恒为空**：`summary` 是工具行才有的字段（`tool-input.ts` 从入参
   * 里编出来的），子代理行从来不写它。于是那张卡收起之后只剩专家名两个字，夹在助手
   * 正文之间读起来像模型突然蹦出一个词——而紧挨着的那张「派出专家」工具卡上，专家名
   * 与任务正文一样不落地摆着。同一件事，画两遍，说得全的那一遍还要被撤掉。
   *
   * 摆的是 `preview`，也就是**这一刻它那一栏里的东西**：跑着的时候是它领的任务
   * （`subagent.started` 的 `task`），收场之后是它给出的结论（`subagent.report` 的
   * `summary`，见 `transcript-subagent.ts` 的字段合并）。两者都是"这张卡此刻唯一
   * 值得先读的一行"，不必分两个字段。
   */
  /*
   * **但历史那条链上一个字都不摆。**
   *
   * 判据与折叠规则那道让位闸同一个（`transcript-groups.ts` 的 `dispatchToolIds`）：
   * `workTitle` 只由 `subagent.started` 写下（`transcript-subagent.ts`），它不在，
   * 这一行就是从日志里那条 `subagent.report` 投影出来的（`core/session/replay.ts`）。
   * 那时 `preview` 是**进模型上下文的全文**，首行正是那句包裹说明——里面裹着一个
   * 不透明的子代理标识，而那一行 71 个字符、`SUMMARY_LIMIT` 是 80，一个字都截不掉。
   * 于是屏幕上常驻一串标识，正是 `process-names.ts` 那条裁决禁的事；更糟的是标题
   * 此时已退到类别词、标签被 `tag === title` 吞掉，那张卡上就只剩「子代理」和一串标识。
   *
   * **正文一个字不丢**：`detailBody` 照旧返回 `preview`，而摘要行一撤，下面
   * `hasDetail` 那条"正文与摘要逐字相同就不给箭头"反而更容易判成可展开——标识从
   * "常驻可见"降到"用户主动点开、且读到的是模型当初看到的那段原文"。
   *
   * 判据为什么不是"这一帧是不是回放"：转录行上没有这个标记，理由与那道让位闸一字
   * 不差。**代价如实记**：断线续传时只收到报告帧的那一行同样没有 `workTitle`，而它的
   * `preview` 其实是裸结论、本来摆得出来——这里分辨不了两者（`summary` 这个字段两种
   * 来路两种含义，见 `protocol/subagent.ts` 上的说明），宁可少摆一行。
   */
  if (row.kind === 'subagent') {
    return row.workTitle === undefined ? undefined : summaryLineOf(row.preview);
  }
  if (row.kind !== 'member') {
    return row.summary;
  }
  // 内置专家显示中文称呼，用户自己写的原样显示标识（`agent-identity.ts`）。
  const expert = row.expert ?? '';
  return expert === '' ? undefined : expertIdentityOf(expert).label;
}

/**
 * 详情区。**默认走 markdown**——工具输出与思考流本来就是带代码块、列表、
 * 树形图的正文，直接塞进 `{body}` 会糊成一坨。
 *
 * `detailKind === 'plain'` 那一档是「接收入参 12 KB」这种自己拼出来的一行字：
 * 它不是模型写的正文，进渲染器只会白花一次解析。
 */
/**
 * 这张卡**有没有东西可展开**。
 *
 * 判定必须由知情的一方给：`ProcessShell` 那边只拿得到 children，而传进去的永远是
 * React 元素（甚至是含 `undefined` 的数组），它只是**渲染出** `null`。靠它推，
 * 结论恒为"可展开"，于是没有输出的工具照样摆一个点开是空的箭头。
 */
function hasDetail(row: GuiRow): boolean {
  // 原因那一块也是内容。不算进来的话，一次只有原因、没有输出的失败会被判成"没东西
  // 可展开"，`ProcessShell` 于是连折叠区都不渲染——原因写到了行上，还是上不了屏。
  if (failureReasonOf(row) !== undefined) {
    return true;
  }
  /*
   * **「在我的文件打开」也住在折叠区里**，因此它一样算内容。
   *
   * 这一条是补的：`hasDetail` 从前只看正文与原因，而带 `locator` 的行（子代理的
   * 完整产出溢出到了我的文件）若正文恰好没有可展开的东西，整个折叠区连同那个入口
   * 一起不渲染——回读那份产出的唯一路径就此从屏幕上消失，且没有一处会报错。
   */
  if (row.locator !== undefined) {
    return true;
  }
  const body = detailBody(row);
  if (body === '' && row.argBytes !== undefined) {
    return true;
  }
  /*
   * **正文与标题栏上已经摆出来的那一行逐字相同时，不给箭头。**
   *
   * 子代理领的任务多数只有一句，它现在同时是摘要与折叠区的全部内容——留着箭头，
   * 用户点开看到的是刚刚读过的那一行。`ProcessShell` 早就立过这条规矩：一个骗人的
   * 交互比没有交互糟。结论有第二行时 `summaryLineOf` 只截首行，两者不等，箭头照给。
   */
  return body !== '' && body !== processTitle(row) && body !== processSummary(row);
}

/**
 * 这张卡该摆出来的**收场原因**（`GuiRow.reason`）。
 *
 * 空串不摆：那是"上游明确无可奉告"，摆一个空框比不摆更糟——用户会以为界面又吞了
 * 什么。它与"上游没说"仍然分得开，分辨落在卡片根节点的 `data-fail-reason` 上
 * （在 / 不在），不落在这段正文上。
 */
function failureReasonOf(row: GuiRow): string | undefined {
  return row.reason === undefined || row.reason === '' ? undefined : row.reason;
}

/**
 * 失败 / 被中断时那一句给人读的话，**摆在详情最前面**。
 *
 * 它不与 `ProcessDetail` 合成一块：那一块是"它得出了什么 / 它对什么下手"，这一块是
 * "它为什么没走到底"。合起来之后，正文空着的失败（失败时 `summary` 按定义就是空的）
 * 就只剩一张写着「失败」的空卡——现场看到的正是这一幕。
 *
 * **原样摆，不加一个字**。「执行失败」「出错了」这种概括等于没说，模型与用户都据此
 * 做不了下一步；而原因是开集（崩溃的异常、中断者给的话、预算耗尽），本来就没有一句
 * 通用的话概括得了它。
 */
function FailureReason(props: { row: GuiRow }): ReactNode {
  const reason = failureReasonOf(props.row);
  if (reason === undefined) {
    return null;
  }
  return (
    // 桌面壳整页禁选，而这一块常是用户去搜索、去贴进 issue 的那句报错原文。
    <div className={styles.detailBody} data-process-detail="reason" data-selectable>
      {reason}
    </div>
  );
}

function ProcessDetail(props: { row: GuiRow }): ReactNode {
  const row = props.row;
  const body = detailBody(row);
  /*
   * 入参还在流式传输、正文还一个字都没有时，报一下进度。
   *
   * **只在这一刻报**：正文一到就换成正文（那才是用户要看的），字节数为 0 时
   * 一个字都不说——入参一次给全的工具 `bytes` 恒为 0，那行字纯属噪音，
   * 而它此前铺满了整块屏幕。
   */
  if (body === '' && row.argBytes !== undefined) {
    return (
      <div className={styles.detailBody} data-process-detail="plain">
        {`接收入参 ${formatBytes(row.argBytes)}`}
      </div>
    );
  }
  if (body === '' || body === processTitle(row)) {
    return null;
  }
  /*
   * 入参正文是 JSON，不是模型写的正文——丢进 markdown 渲染器只会白花一次解析，
   * 还会把里面的下划线、星号当成语法吃掉。
   */
  const args = (row.preview ?? '') === '' && (row.argsText ?? '') !== '';
  if (args || row.detailKind === 'plain' || toolDetailKindOf(row.name) === 'plain') {
    // 桌面壳整页禁选，这里常是工具入参 / 原始输出（路径、报错），一样得抄得走。
    return (
      <div className={styles.detailBody} data-process-detail="plain" data-selectable>
        {body}
      </div>
    );
  }
  const live = !row.frozen;
  return (
    <div
      className={styles.detailBody}
      data-process-detail="markdown"
      data-md="true"
      data-selectable
    >
      <RawOutputNote row={row} />
      <MarkdownBody text={body} live={live} />
    </div>
  );
}

/**
 * 这一块是**工具自己吐出来的原文**，不是产品在说话。
 *
 * 两件事一句话交代完：
 *
 *  1. **它为什么是英文。** 外部命令行（Claude Code / Codex / Gemini CLI）的回执是英文，
 *     一个中文界面里冒出整句英文会被读成"界面坏了"。**不翻译、不改写**——改写外部程序
 *     的输出会失真，正确做法是标明它的出处，与产品自己的措辞分开
 *     （`rules/user-facing-copy.md` 管的是产品自己的字）。
 *  2. **它被截掉了多少。** 截断本身留着（长回执确实要截），但**截了就得说**：
 *     断在半句话上而一个字不交代，用户实测报的是「内容被截断了，导致看起来不对」。
 */
function RawOutputNote(props: { row: GuiRow }) {
  const omitted = props.row.previewOmitted;
  if (props.row.kind !== 'tool') {
    return null;
  }
  return (
    <p
      className={styles.rawOutputNote}
      data-process-raw-output="true"
      {...(omitted === undefined ? {} : { 'data-output-omitted': String(omitted) })}
    >
      {omitted === undefined
        ? '以下是工具的原始输出，按原文显示。'
        : `以下是工具的原始输出，按原文显示；内容过长，已省略中间 ${String(omitted)} 个字符。`}
    </p>
  );
}

function detailBody(row: GuiRow): string {
  if (row.kind === 'subagent' || row.kind === 'member' || row.kind === 'tool') {
    /*
     * 没有输出的工具（`subagent_start`、`work_update`）此前点开是空的——它们
     * 从头到尾一个字都不吐。入参正文因此是那一刻**唯一可看的东西**：
     * 派了什么任务、改的是哪一项。有输出之后就让位给输出。
     */
    return row.preview === undefined || row.preview === '' ? (row.argsText ?? '') : row.preview;
  }
  if (row.kind === 'think') {
    return firstNonEmpty(row.text, row.preview);
  }
  if (row.kind === 'task') {
    return row.text ?? '';
  }
  return '';
}

/*
 * **正文住 `process-names.ts`，这里只再导出一次。**
 *
 * 摘要那一侧（`tool-input.ts`）也要翻状态，而它是纯投影，不该为了一个字符串映射
 * 把整条 React 组件链拖进自己的模块图。已经从这里取的地方不必跟着改导入。
 */
export { processState };
