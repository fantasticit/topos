import { Button } from '../../illustrated/controls.js';
import type { ReactNode } from 'react';

import { firstNonEmpty, processIdentityOf, processTitle } from '../lib/agent-identity.js';
import type { ProcessRowView } from '../lib/process-row.js';
import { formatBytes } from '../lib/format-bytes.js';
import { defaultOpenOf, processState, toolDetailKindOf } from '../lib/process-names.js';
import { AgentAvatar } from './AgentAvatar.js';
import { quotedPageTitle, useFilePageTitle } from './file-page-title.js';
import { MarkdownBody } from './MarkdownBody.js';
import { ProcessShell } from './ProcessShell.js';
import styles from './process-card.module.css';

export function ProcessCard<Row extends ProcessRowView>(props: {
  row: Row;
  children?: ReactNode;
  onOpenLibrary?: (() => void) | undefined;
}) {
  const row: ProcessRowView = props.row;
  const title = processTitle(row);
  const summary = processSummary(row);
  return (
    <ProcessShell
      defaultOpen={defaultOpenOf(row)}
      title={title}
      icon={processIcon(row)}
      {...(summary === undefined ? {} : { summary })}
      {...(row.status === undefined ? {} : { state: processState(row.status) })}
      pinned={props.children}
      expandable={hasProcessDetail(row)}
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
      }}
    >
      <ProcessEvidence row={row} onOpenLibrary={props.onOpenLibrary} />
    </ProcessShell>
  );
}

/**
 * 一次过程**展开后看得到的证据**：收场原因、输出 / 入参正文、在文件页打开的入口。
 *
 * 过程卡的折叠区与处理记录导轨点开一行时摆的是同一份，判据也同一份
 * （{@link hasProcessDetail}）——两处各写一份的下场是一边有入口、一边没有。
 */
export function ProcessEvidence(props: {
  row: ProcessRowView;
  onOpenLibrary?: (() => void) | undefined;
}): ReactNode {
  const row = props.row;
  const page = quotedPageTitle(useFilePageTitle());
  return (
    <>
      <FailureReason row={row} />
      <ProcessDetail row={row} />
      {row.locator === undefined || page === undefined ? null : (
        <Button
          type="link"
          size="small"
          className={styles.open ?? ''}
          data-open-library=""
          onClick={props.onOpenLibrary}
        >
          在{page}中打开
        </Button>
      )}
    </>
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
function processIcon(row: ProcessRowView): ReactNode {
  return <AgentAvatar fill icon={processIdentityOf(row).icon} />;
}

/** 标题旁边那一行小字：来自入参摘要（`tool-input.ts`）。 */
function processSummary(row: ProcessRowView): string | undefined {
  return row.summary;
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
export function hasProcessDetail(row: ProcessRowView): boolean {
  // 原因那一块也是内容。不算进来的话，一次只有原因、没有输出的失败会被判成"没东西
  // 可展开"，`ProcessShell` 于是连折叠区都不渲染——原因写到了行上，还是上不了屏。
  if (failureReasonOf(row) !== undefined) {
    return true;
  }
  /*
   * **「在文件页打开」也住在折叠区里**，因此它一样算内容：带 `locator` 的行（完整产出
   * 溢出到了文件页）若正文恰好没有可展开的东西，整个折叠区连同那个入口一起不渲染——
   * 回读那份产出的唯一路径就此从屏幕上消失，且没有一处会报错。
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
   * 留着箭头，用户点开看到的是刚刚读过的那一行。`ProcessShell` 早就立过这条规矩：
   * 一个骗人的交互比没有交互糟。
   */
  return body !== '' && body !== processTitle(row) && body !== processSummary(row);
}

/**
 * 这张卡该摆出来的**收场原因**（``reason``）。
 *
 * 空串不摆：那是"上游明确无可奉告"，摆一个空框比不摆更糟——用户会以为界面又吞了
 * 什么。它与"上游没说"仍然分得开，分辨落在卡片根节点的 `data-fail-reason` 上
 * （在 / 不在），不落在这段正文上。
 */
function failureReasonOf(row: ProcessRowView): string | undefined {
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
function FailureReason(props: { row: ProcessRowView }): ReactNode {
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

function ProcessDetail(props: { row: ProcessRowView }): ReactNode {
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
 *  1. **它为什么是英文。** 外部命令行（各家命令行 Agent）的回执是英文，
 *     一个中文界面里冒出整句英文会被读成"界面坏了"。**不翻译、不改写**——改写外部程序
 *     的输出会失真，正确做法是标明它的出处，与产品自己的措辞分开
 *     （`control/rules/user-facing-copy.md` 管的是产品自己的字）。
 *  2. **它被截掉了多少。** 截断本身留着（长回执确实要截），但**截了就得说**：
 *     断在半句话上而一个字不交代，用户实测报的是「内容被截断了，导致看起来不对」。
 */
function RawOutputNote(props: { row: ProcessRowView }) {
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

function detailBody(row: ProcessRowView): string {
  if (row.kind === 'tool') {
    /*
     * 没有输出的工具此前点开是空的——它们
     * 从头到尾一个字都不吐。入参正文因此是那一刻**唯一可看的东西**：
     * 派了什么任务、改的是哪一项。有输出之后就让位给输出。
     */
    return row.preview === undefined || row.preview === '' ? (row.argsText ?? '') : row.preview;
  }
  if (row.kind === 'think') {
    return firstNonEmpty(row.text, row.preview);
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
export type { ProcessRowView } from '../lib/process-row.js';
