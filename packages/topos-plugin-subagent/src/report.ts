/**
 * 报告投递：子代理的结论怎么进到父代理的上下文里。
 *
 * 这是**上下文防火墙唯一的门**。子代理的中间过程留在它自己的会话日志里，能穿过这道门
 * 的只有一个 `SubagentReport`——因此"父代理只收结论"不是靠自觉，是靠这条通道的入参
 * 里根本没有子代理的历史。
 *
 * 三条纪律写在这个文件里，别处不许再有第二份：
 *
 *  1. **默认静默，且静默是"完成时什么都不做"**。若干子代理相近时间完成时逐个唤醒父
 *     代理，会把它的上下文冲垮——而那正是一开始要把它们隔离出去的原因。所以完成时
 *     只入队：既不喊人，**也不往父代理的流里写**。写了同样是打断——报告会插在父代理
 *     一轮的中间（比如工具调用与它的结果之间），把那一轮的历史劈成两半。
 *  2. **静默不等于丢弃**。入队的报告在父代理**下一次自然读取**（下一步装配上下文时
 *     调用 `deliverPendingReports`）落进日志，随即被投影看见。
 *  3. **进父代理上下文的全部文本写在事件里**（design §7 推论一）。包裹说明是
 *     `renderSubagentReport` 的产物、连同结论一起原样落进 `work.injected`，
 *     `session/derive.ts` 只做一次搬运。否则那段包裹说明就是"模型看得见却没被记录"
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
import type { SubagentReportEvent } from '@topos/core/extension';

import type { ReportDelivery, SubagentReport, SubagentStatus } from './types.js';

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

export interface ReportInboxOptions {
  /**
   * 唤醒信号。**只有显式声明 `wake` 的报告才会触发它**——缺省投递方式一次都不调用。
   * 具体"唤醒"意味着什么（打断等待、插一轮）由装配方决定，本模块只负责不乱喊。
   */
  readonly onWake?: (report: SubagentReport) => void;
}

/**
 * 待投递报告的收件箱。
 *
 * `pending()` 只给快照、`settle(count)` 只砍队首：投递必须先落盘再出队，中途崩了
 * 宁可下一步重发，也不能让一份报告"入了库却谁也看不见"。而按队首砍是安全的——
 * 投递期间新完成的子代理只会追加到队尾。
 */
export interface ReportInbox {
  /** 入库。返回本次是否请求了唤醒（即调用方是否显式声明了 `wake`）。 */
  submit(report: SubagentReport, delivery?: ReportDelivery): boolean;
  /** 待投递的报告，按完成先后（提交顺序）。 */
  pending(): readonly SubagentReport[];
  /** 队首 `count` 份已经落盘，出队。 */
  settle(count: number): void;
}

export function createReportInbox(options: ReportInboxOptions = {}): ReportInbox {
  const queue: SubagentReport[] = [];
  return {
    submit(report: SubagentReport, delivery?: ReportDelivery): boolean {
      queue.push(report);
      // 缺省即静默：只有**显式**写 'wake' 才唤醒。任何"看起来挺重要的就喊一声"的
      // 启发式都会把默认值悄悄变成 wake，第一条纪律就此失效。
      const wake = delivery === 'wake';
      if (wake) {
        options.onWake?.(report);
      }
      return wake;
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
  /** 事件时间戳。由调用方给——本模块不读时钟，纯函数性质才守得住。 */
  readonly at?: number | undefined;
}

export interface ReportDeliveryResult {
  /** 本次落进父代理日志的报告，按投递顺序。空数组即这一步没有任何报告。 */
  readonly delivered: readonly SubagentReport[];
}

/**
 * 报告事件。**专用类型 `subagent.report`，不骑在 `work.injected` 上。**
 *
 * 骑在别的事件上省下的是一次类型改动，付出的是三样东西：design §7 那条推论
 * （新增一种模型可见输入 = 新增一个会话事件）当场破例；工作项视图的幂等指纹
 * 取自"最近一条仍然可见的 `work.injected` 正文"，报告混进去会顶替它、让下一步的
 * 工作项视图白白重发；溢出的定位符没有结构化落点，枚举时只能解析文案。
 */
function toEvent(report: SubagentReport, at: number | undefined): SubagentReportEvent {
  return {
    type: 'subagent.report',
    text: renderSubagentReport(report),
    subagentId: report.id,
    status: report.status,
    // **专家名跟着报告落盘**：不带上它，日志里就只剩一个随机标识，
    // 而"派出去的是谁"只活在跑完就散的 `subagent.started` 里。没有就不写这个键。
    ...(report.expert === undefined ? {} : { expert: report.expert }),
    ...(report.locator === undefined ? {} : { locator: report.locator }),
    ...(at === undefined ? {} : { at }),
  };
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
  await options.log.append(pending.map((report) => toEvent(report, at)));
  // 先落盘、后出队。反过来的话，写失败就等于把报告悄悄扔了——而"静默"从来不包括"丢弃"。
  options.inbox.settle(pending.length);
  return {
    delivered:
      at === undefined ? pending : pending.map((report) => ({ ...report, deliveredAt: at })),
  };
}

/**
 * 向可续子代理追问：把问题写进**子代理自己已有的日志**。
 *
 * "保留自身上下文作答"就是这一条——追问接在它原有的历史后面，而不是另起一份空日志。
 * 用 `user.message` 是因为对子代理而言，父代理就是它的用户；问题原文不加包裹，
 * 加了就等于替父代理改口。
 *
 * **不往父代理的日志里写**：父代理那一侧的记录来自它自己发起追问的那一轮（工具调用
 * 与工具结果），在这里再写一遍就是同一件事记两份，重放时会看到父代理问了两次。
 */
export async function appendFollowUpQuestion(
  log: ReportDeliveryPort,
  question: string,
  at?: number,
): Promise<{ from: number; to: number }> {
  const base = { type: 'user.message', text: question } as const;
  return log.append([at === undefined ? base : { ...base, at }]);
}
