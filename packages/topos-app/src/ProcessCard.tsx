import type { ReactNode } from 'react';
import { Button } from 'antd';

import { AgentIcon } from './AgentIcon.js';
import { expertIdentityOf, processIdentityOf } from './agent-identity.js';
import { MarkdownBody } from './MarkdownBody.js';
import { ProcessShell } from './ProcessShell.js';
import {
  defaultOpenOf,
  PROCESS_KIND_LABELS,
  processState,
  toolDetailKindOf,
} from './process-names.js';
import { formatBytes, type GuiRow } from './transcript-model.js';
import styles from './process-card.module.css';

export function ProcessCard(props: {
  row: GuiRow;
  children?: ReactNode;
  onOpenLibrary?: (() => void) | undefined;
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
      pinned={props.children}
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
      }}
    >
      <ProcessDetail row={row} />
      {row.locator === undefined ? null : (
        <Button
          type="link"
          size="small"
          className={styles.open ?? ''}
          data-open-library=""
          onClick={props.onOpenLibrary}
        >
          在资料库打开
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

function firstNonEmpty(...parts: Array<string | undefined>): string {
  for (const part of parts) {
    if (part !== undefined && part !== '') {
      return part;
    }
  }
  return '';
}

/**
 * 图标与色调都由**身份**给（`agent-identity.ts`）：读文件是蓝的、执行命令是紫的、
 * 派出去的专家各有各的颜色。此前四类事共用两个灰图标，一屏过程得逐条读字才分得清。
 */
function processIcon(row: GuiRow): ReactNode {
  return <AgentIcon icon={processIdentityOf(row).icon} />;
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
 * 标题旁边那一行小字。
 *
 * 工具行来自入参摘要（`tool-input.ts`）；成员行是**它用的是谁的本事**——成员名回答
 * "团里的哪个位置"，专家回答"这个位置上用的是谁的本事"，缺了后者，一屏成员卡看不出
 * 各自的能力，而同一个专家本来就可以出现在两个位置上。
 */
function processSummary(row: GuiRow): string | undefined {
  if (row.kind !== 'member') {
    return row.summary;
  }
  // 内置专家显示中文称呼，用户自己写的原样显示标识（`agent-identity.ts`）。
  const expert = row.expert ?? '';
  return expert === '' ? undefined : expertIdentityOf(expert).label;
}

function processTitle(row: GuiRow): string {
  if (row.kind === 'subagent') {
    /*
     * 内置专家显示中文名（「调研员」而不是 `researcher`）——那个称呼来自资产自己的
     * 描述，不是这里编的。用户自己写的专家原样显示标识，见 `agent-identity.ts`。
     */
    /*
     * **退路里没有行标识**。子代理标识按协议是不透明串（`protocol/subagent.ts` 明说
     * 不得从中解析出名称），摆上去用户读到的是「1391874d-6d2c-…」——一行里没有一个字
     * 是给他的。续传时可能只收到状态帧（那一帧不带名字也不带任务），最后退到类别词。
     */
    return firstNonEmpty(processIdentityOf(row).label, row.preview, PROCESS_KIND_LABELS.subagent);
  }
  /*
   * 成员的标题是**成员名**，不是任务、更不是行标识（那里面裹着不透明的工作项标识）。
   * 同上，编不出名字时退到类别词，不把标识摆给用户看。
   */
  if (row.kind === 'member') {
    return firstNonEmpty(row.name, PROCESS_KIND_LABELS.member);
  }
  if (row.kind === 'tool') {
    // 工具名换成给人看的名字。**认不出的原样显示**，见 process-names.ts。
    return row.name === undefined ? firstNonEmpty(row.preview) : processIdentityOf(row).label;
  }
  if (row.kind === 'think') {
    // 思考流的正文归内容区：整段思考塞进标题，折叠头就成了一堵墙。
    return '思考';
  }
  return firstNonEmpty(row.preview, row.name);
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
  const body = detailBody(row);
  if (body === '' && row.argBytes !== undefined) {
    return true;
  }
  return body !== '' && body !== processTitle(row);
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
    return (
      <div className={styles.detailBody} data-process-detail="plain">
        {body}
      </div>
    );
  }
  const live = !row.frozen;
  return (
    <div className={styles.detailBody} data-process-detail="markdown" data-md="true">
      <MarkdownBody text={body} live={live} />
    </div>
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
