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
  /** 退出码。`null` 与缺席都不写这个键——两者对用户是同一件事：没有退出码。 */
  readonly exitCode?: number | undefined;
  /** 收场原因。**只有出错那一档有**，别的档它只是把状态词再说一遍。 */
  readonly reason?: string | undefined;
}

export interface BackgroundProcessView {
  readonly items: readonly BackgroundProcessItem[];
  /** **只数运行中的**：它回答的是「现在有几个进程在占着这台机器」。 */
  readonly runningCount: number;
  /** 终态里被省掉了几条。**省略了要说省了多少**，由调用方摆出来。 */
  readonly hiddenSettled: number;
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

/**
 * 终态最多摆几条。**一处说了算**，用例与实现读同一个常量——写死一个 3 在用例里，
 * 改这个数时用例会红在一个与行为无关的地方。
 *
 * 为什么要有这个上限，而不是"只摆运行中"或者"全摆"：三条约束同时成立，
 * 整段在 design.md D6。一句话是：停掉的结果必须原地看得见（所以终态要留得住），
 * 而已经收场的那些不需要用户做任何事（所以不能任它们堆满一屏）。
 */
export const SETTLED_LIMIT = 3;

const RUNNING = 'running';
const FAILED = 'failed';

/**
 * 一条进程此刻该是哪个色调。
 *
 * **与状态词读同一个值**（`entry.status`），不是从中文词反查——那等于在界面层新建
 * 一张「中文词 → 色调」的表，而措辞一改它就静默错位（`active-dock.ts` 的
 * `DockItem.status` 上记着同一条）。
 *
 * 认不出的落 `slate`：它是 `tokens.css` 里 `[data-tone]` 的缺省档，含义正好是
 * 「没有特别要说的」——把一个不认识的状态染成绿色或红色，是屏幕上的一句假话。
 */
function toneOf(status: string): BackgroundProcessItem['tone'] {
  if (status === RUNNING) {
    return 'green';
  }
  return status === FAILED ? 'rose' : 'slate';
}

function itemOf(entry: BackgroundProcessSnapshot, now: number): BackgroundProcessItem {
  const running = entry.status === RUNNING;
  /*
   * **终态不摆耗时。** 注册表只记了起始时刻，没有记它什么时候收的场
   * （`background.ts` 的 `BackgroundSnapshot`），拿"现在减起始"去算一条两小时前就退了
   * 的进程，得到的是一个越看越大的假数字。少说一句，不说假话。
   */
  const elapsed = running ? durationTextOf(Math.max(0, now - entry.startedAt)) : undefined;
  return {
    id: entry.id,
    command: entry.command,
    status: entry.status,
    statusLabel: backgroundStatusLabelOf(entry.status),
    running,
    tone: toneOf(entry.status),
    ...(elapsed === undefined ? {} : { elapsedText: `已运行 ${elapsed}` }),
    ...(typeof entry.exitCode === 'number' ? { exitCode: entry.exitCode } : {}),
    /*
     * **只有出错那一档带原因。** 被停掉的那一条原因恒为「已被收走」，而它旁边的状态词
     * 已经写着「已停止」——同一句话在同一行说两遍。出错那一档不同：原因里装着"没能启动
     * 是因为什么"或者"撞了墙钟上限"，那是这一行唯一说得出「为什么」的东西。
     */
    ...(entry.status === FAILED && entry.reason !== undefined ? { reason: entry.reason } : {}),
  };
}

/** 新的在前。同一毫秒起的两条按原顺序（`sort` 在本引擎上稳定）。 */
function byNewest(left: BackgroundProcessSnapshot, right: BackgroundProcessSnapshot): number {
  return right.startedAt - left.startedAt;
}

/**
 * 这一节的全部内容。
 *
 * **运行中的一条都不省**——它们正是用户要处置的那些，省掉任何一条，这一节就答不了
 * 「现在有几个进程在占着这台机器」。终态的那些按 {@link SETTLED_LIMIT} 钳到最近几条，
 * 被省掉的条数交给调用方如实说出来。
 *
 * `now` 只用来算"已经跑了多久"，不参与排序与筛选：排序读的是 `startedAt`，
 * 筛选读的是 `status`——两者都与此刻几点无关，因此这个函数在同一份入参下永远稳定。
 */
export function backgroundProcessViewOf(
  rows: readonly BackgroundProcessSnapshot[],
  now: number,
): BackgroundProcessView {
  const running = rows.filter((entry) => entry.status === RUNNING).sort(byNewest);
  const settled = rows.filter((entry) => entry.status !== RUNNING).sort(byNewest);
  const shown = settled.slice(0, SETTLED_LIMIT);
  return {
    items: [...running, ...shown].map((entry) => itemOf(entry, now)),
    runningCount: running.length,
    hiddenSettled: settled.length - shown.length,
  };
}
