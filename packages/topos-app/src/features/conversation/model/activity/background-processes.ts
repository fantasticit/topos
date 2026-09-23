/**
 * 活动面板底部「后台进程」那一节的**派生层**。
 *
 * ## 它为什么不在 `active-dock.ts` 里
 *
 * 那份文件算的是**工作项**（以及顶着工作项身份的子代理、成员、流程）：去重按工作项
 * 标识、进度按 `done` / 全部、依赖按 `dependsOn`。一条长驻进程一样都对不上——它没有
 * 工作项标识，没有转录行（因此点一下无处可跳），也不在「这件事还剩多少」的分母里。
 * 把它塞进那个纯函数，就得给它塞第三个来源，而那个函数今天的全部价值就是纯
 * （整段裁决在 `topos-background-process-visibility` 的 design.md D4）。
 *
 * ## 三条纪律，与邻居那份逐字相同
 *
 *  1. **纯函数**：同一份入参永远算出同一份结果。时间从入参进来（`now`），
 *     **不在这里读钟**——读钟的话"已经跑了多久"会在渲染中途变，而用例测不出它。
 *  2. **措辞一个字都不新造**：状态词取自 `@topos/ui` 的 `backgroundStatusLabelOf`，
 *     耗时取自 `durationTextOf`（"这个应用里时刻与耗时各只有一个说法"）。
 *  3. **色值不在这里**：只算出色调那一档（`data-tone` 的值），由 `tokens.css` 把它
 *     接到通道上。
 */
import { durationTextOf } from '@/shared/lib/moment-text.js';
import { backgroundStatusLabelOf } from '@/shared/lib/process-names.js';

/**
 * 宿主交出来的一条（`session.background.list` 的那个形状）。
 *
 * `status` 刻意是 `string` 而不是四个字面量的联合：线上那个值按协议是不透明字符串，
 * 收窄成联合等于在类型上声称"不可能有别的"，而真出现别的时 TypeScript 一个字都不说，
 * 屏幕上却会整条掉队。认不出的那一档由 {@link toneOf} / {@link backgroundStatusLabelOf}
 * 各自兜住。
 */
export interface BackgroundProcessSnapshot {
  readonly id: string;
  /** 模型写的那条命令原文。 */
  readonly command: string;
  readonly status: string;
  /** epoch 毫秒。 */
  readonly startedAt: number;
  /** 被信号杀掉时线上是 `null`——那不是"退出码 null"，是没有退出码。 */
  readonly exitCode?: number | null | undefined;
  readonly reason?: string | undefined;
}

/** 面板上一行需要的全部。**不含输出**——读输出是转录里那张卡片的事。 */
export interface BackgroundProcessItem {
  /**
   * 进程标识。**不上屏**（它是内部标识），只当列表的键与「停止」那次调用的入参。
   * 与 `DockItem.workId` 同一条理由。
   */
  readonly id: string;
  /** 原样带过来，一个字不改写。**这正是用户要看的东西。** */
  readonly command: string;
  /** 原样带上线上那个值。**给圆点形状与色调用**，不上屏。 */
  readonly status: string;
  readonly statusLabel: string;
  /** 能不能停。**判据只有一处**，圆点、状态词、按钮三处读的都是它。 */
  readonly running: boolean;
  /** `data-tone` 的那一档。 */
  readonly tone: 'green' | 'rose' | 'slate';
  /** 已经跑了多久。**只有运行中的那几条有**（见 {@link backgroundProcessViewOf}）。 */
  readonly elapsedText?: string | undefined;
}

export interface BackgroundProcessView {
  readonly items: readonly BackgroundProcessItem[];
  /** **只数运行中的**：它回答的是「现在有几个进程在占着这台机器」。 */
  readonly runningCount: number;
}

/**
 * 这一节对外的那个口子：**摆什么 + 怎么停**。
 *
 * 类型住在 `model/` 而不是 `application/`，是分层逼出来的、也是对的：`ui/` 按边界
 * 拿不到 `data/`，`application/` 拿不到 `data/` 与 `platform/`，而这三层都要说得出
 * 「那一节收的是什么」。放在最底下那一层，三处读的是同一份定义
 * （`test/package/module-boundaries.test.ts` 守着这条边）。
 */
export interface BackgroundProcessPort {
  readonly view: BackgroundProcessView;
  /** 停一条。**失败原样抛**——界面靠它决定摆不摆那条三段式的话。 */
  stop(processId: string): Promise<void>;
}

const RUNNING = 'running';

/**
 * 一条进程此刻该是哪个色调。
 *
 * **与状态词读同一个值**（`entry.status`），不是从中文词反查——那等于在界面层新建
 * 一张「中文词 → 色调」的表，而措辞一改它就静默错位（`active-dock.ts` 的
 * `DockItem.status` 上记着同一条）。
 *
 * 派生层只把 `running` 交给这里；保留按状态判断，是为了让状态词、形状与色调仍读
 * 同一个上游判据。
 */
function toneOf(status: string): BackgroundProcessItem['tone'] {
  return status === RUNNING ? 'green' : 'slate';
}

function itemOf(entry: BackgroundProcessSnapshot, now: number): BackgroundProcessItem {
  const running = entry.status === RUNNING;
  const elapsed = durationTextOf(Math.max(0, now - entry.startedAt));
  return {
    id: entry.id,
    command: entry.command,
    status: entry.status,
    statusLabel: backgroundStatusLabelOf(entry.status),
    running,
    tone: toneOf(entry.status),
    elapsedText: `已运行 ${elapsed}`,
  };
}

/** 新的在前。同一毫秒起的两条按原顺序（`sort` 在本引擎上稳定）。 */
function byNewest(left: BackgroundProcessSnapshot, right: BackgroundProcessSnapshot): number {
  return right.startedAt - left.startedAt;
}

/**
 * 这一节的全部内容。
 *
 * **只摆运行中，并且一条都不省**——它们正是用户要处置的那些。结束、停止、失败以及
 * 未知的非运行状态都退出监控区；它们的历史结果留在对话转录中。
 *
 * `now` 只用来算"已经跑了多久"，不参与排序与筛选：排序读的是 `startedAt`，
 * 筛选读的是 `status`——两者都与此刻几点无关，因此这个函数在同一份入参下永远稳定。
 */
export function backgroundProcessViewOf(
  rows: readonly BackgroundProcessSnapshot[],
  now: number,
): BackgroundProcessView {
  const running = rows.filter((entry) => entry.status === RUNNING).sort(byNewest);
  return {
    items: running.map((entry) => itemOf(entry, now)),
    runningCount: running.length,
  };
}
