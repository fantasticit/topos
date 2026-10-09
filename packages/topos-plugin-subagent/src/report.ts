/**
 * 报告投递：子代理的结论怎么进到父代理的上下文里。
 *
 * 这是**上下文防火墙唯一的门**。子代理的中间过程留在它自己的会话日志里，能穿过这道门
 * 的只有一个 `SubagentReport`——因此"父代理只收结论"不是靠自觉，是靠这条通道的入参
 * 里根本没有子代理的历史。
 *
 * 三条纪律写在这个文件里，别处不许再有第二份：
 *
 *  1. **一律静默，且静默是"完成时什么都不做"**。若干子代理相近时间完成时逐个唤醒父
 *     代理，会把它的上下文冲垮——而那正是一开始要把它们隔离出去的原因。所以完成时
 *     只入队：既不喊人，**也不往父代理的流里写**。写了同样是打断——报告会插在父代理
 *     一轮的中间（比如工具调用与它的结果之间），把那一轮的历史劈成两半。
 *
 *     这里从前有一个 `wake` 投递方式与一个 `onWake` 回调。**两样都删了**：整棵树上
 *     没有任何一处产得出 `wake`（`suite.ts` 调 `createReportInbox()` 不传 `onWake`、
 *     `inbox.submit(report)` 不传投递方式），于是那条分支从来没有被走过一次。
 *  2. **静默不等于丢弃**。入队的报告在父代理**下一次自然读取**（下一步装配上下文时
 *     调用 `deliverPendingReports`）落进日志，随即被投影看见。
 *  3. **进父代理上下文的全部文本写在事件里**（design §7 推论一）。包裹说明是
 *     `renderSubagentReport` 的产物、连同结论一起原样落进报告事件的载荷，并由写入时内联
 *     封存的模型投影逐字搬运（`events.ts`）。否则那段包裹说明就是"模型看得见却没被记录"
 *     的内容，不变量当场破功。
 *
 * **报告不自己截断**：超阈的结论由 `tools.post-execute` 上的溢出策略处理，本层原样透传
 * （溢出发生过就带 `locator`）。在两个地方各截一次，父代理会看到一段被截了两遍、
 * 却只有一个定位符可回读的正文。
 *
 * 本模块**不碰任何 I/O**，也不读时钟：要落事件时经 `ReportDeliveryPort` 这个窄接缝
 * （`SessionLog` 天然满足它），时间戳由调用方给。
 */
import type { SessionEvent } from '@topos/core';

import { subagentReportEvent, type SubagentReportEvent } from './events.js';
import { childSessionIdOf } from './session-id.js';
import type { SubagentReport, SubagentStatus } from './types.js';

/**
 * 落事件所需的那一个动作。窄到只剩 `append`，是为了让本模块拿不到删改的能力——日志只追加。
 * `SessionLog` 结构上满足它，不需要额外适配。
 */
export interface ReportDeliveryPort {
  append(events: readonly SessionEvent[]): Promise<{ from: number; to: number }>;
}

const STATUS_LABEL: Readonly<Record<Exclude<SubagentStatus, 'running'>, string>> = {
  completed: '已完成',
  failed: '失败',
  interrupted: '被中断',
};

/**
 * 渲染一份报告的**完整正文**：包裹说明 + 结论（+ 溢出定位符）。
 *
 * 纯函数，同样的入参永远得到同样的文本——事件正文与重放结果"逐字相同"才立得住。
 * 那句"它的中间过程不在这里"是写给模型看的：不写，模型会以为自己看到的是全部，
 * 从而对着一份摘要下"我已经确认过了"的结论。
 */
export function renderSubagentReport(report: SubagentReport): string {
  const because =
    report.reason === undefined || report.reason === '' ? '' : `（原因：${report.reason}）`;
  const lines = [
    `子代理 #${report.id} ${STATUS_LABEL[report.status]}${because}，以下是它的报告（只有结论，它的中间过程不在这里）：`,
  ];
  // 空结论不留空行：被中断的子代理可能什么都没来得及总结，此时多一行空白就是噪音。
  if (report.summary !== '') {
    lines.push(report.summary);
  }
  if (report.locator !== undefined && report.locator !== '') {
    lines.push(`（完整产出：locator=${report.locator}）`);
  }
  return lines.join('\n');
}

/**
 * 待投递报告的收件箱。
 *
 * `pending()` 只给快照、`settle(count)` 只砍队首：投递必须先落盘再出队，中途崩了
 * 宁可下一步重发，也不能让一份报告"入了库却谁也看不见"。而按队首砍是安全的——
 * 投递期间新完成的子代理只会追加到队尾。
 */
export interface ReportInbox {
  /**
   * 入库。**只入队，什么都不通知**——这就是第一条纪律的执行层落点。
   *
   * 从前它还收一个投递方式、并返回"本次要不要唤醒"。没有任何调用方给过那个参数，
   * 也没有任何调用方读过那个返回值；留着等于在接口上摆一个只有用例走得到的分支。
   */
  submit(report: SubagentReport): void;
  /** 待投递的报告，按完成先后（提交顺序）。 */
  pending(): readonly SubagentReport[];
  /** 队首 `count` 份已经落盘，出队。 */
  settle(count: number): void;
}

export function createReportInbox(): ReportInbox {
  const queue: SubagentReport[] = [];
  return {
    submit(report: SubagentReport): void {
      queue.push(report);
    },
    pending(): readonly SubagentReport[] {
      return [...queue];
    },
    settle(count: number): void {
      queue.splice(0, Math.max(0, count));
    },
  };
}

export interface DeliverPendingOptions {
  readonly log: ReportDeliveryPort;
  readonly inbox: ReportInbox;
  /** 父会话标识：每名子代理的派生会话由它派生（作证与执行记录入口都指向那一条）。 */
  readonly parentSessionId: string;
  /** 卡片上的称呼（专家的职业名）。不给或给不出即退到专家标识。 */
  readonly titleOf?: ((report: SubagentReport) => string | undefined) | undefined;
  /** 事件时间戳。由调用方给——本模块不读时钟，纯函数性质才守得住。 */
  readonly at?: number | undefined;
}

export interface ReportDeliveryResult {
  /** 本次落进父代理日志的报告，按投递顺序。空数组即这一步没有任何报告。 */
  readonly delivered: readonly SubagentReport[];
}

/**
 * 报告事件。**本插件命名空间下的专用扩展事件，不骑在工作项的注入事件上。**
 *
 * 骑在别的事件上省下的是一次类型改动，付出的是三样东西：design §7 那条推论
 * （新增一种模型可见输入 = 新增一个会话事件）当场破例；工作项视图的幂等指纹
 * 取自"最近一条仍然可见的注入正文"，报告混进去会顶替它、让下一步的工作项视图白白重发；
 * 溢出的定位符没有结构化落点，枚举时只能解析文案。
 */
function toEvent(report: SubagentReport, options: DeliverPendingOptions): SubagentReportEvent {
  const expert = report.expert === undefined ? undefined : report.expert;
  const title = options.titleOf?.(report) ?? expert;
  return subagentReportEvent({
    payload: {
      text: renderSubagentReport(report),
      subagentId: report.id,
      status: report.status,
      // **专家名跟着报告落盘**：不带上它，日志里就只剩一个随机标识。没有就不写这个键。
      ...(expert === undefined ? {} : { expert }),
      ...(report.locator === undefined ? {} : { locator: report.locator }),
    },
    childSessionId: childSessionIdOf(options.parentSessionId, report.id),
    ...(title === undefined ? {} : { title }),
    ...(options.at === undefined ? {} : { at: options.at }),
  });
}

/**
 * 父代理下一步开始时调用：把入库的报告一次性落进它的日志。
 *
 * **一次 `append` 落一批**：分多次写会给并发完成的子代理留下交错的机会，父代理读到的
 * 顺序就不再是完成顺序。没有待投递的报告时**什么都不写**——往上下文里塞一句
 * "当前没有报告"是纯粹的噪音。
 */
export async function deliverPendingReports(
  options: DeliverPendingOptions,
): Promise<ReportDeliveryResult> {
  const pending = options.inbox.pending();
  if (pending.length === 0) {
    return { delivered: [] };
  }

  const at = options.at;
  await options.log.append(pending.map((report) => toEvent(report, options)));
  // 先落盘、后出队。反过来的话，写失败就等于把报告悄悄扔了——而"静默"从来不包括"丢弃"。
  options.inbox.settle(pending.length);
  return {
    delivered:
      at === undefined ? pending : pending.map((report) => ({ ...report, deliveredAt: at })),
  };
}

/*
 * 这里从前还有一个 `appendFollowUpQuestion`（把追问写进子代理自己的日志）。
 * **零产线调用者**，只有用例引它——它是可续形态那条从未接通的路上的一块砖，
 * 形态删了，它跟着删。
 */
