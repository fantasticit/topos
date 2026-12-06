/**
 * 定时任务在界面上的**形状与说法**。
 *
 * ## 为什么这些类型在这里再写一遍
 *
 * 权威定义在 `@topos/plugin-automation` 的 `types.ts` 与 `schedule.ts`（**本轮从
 * `packages/topos-host/src/automation/` 搬过去的**，那个目录现在只剩 `dispatch` /
 * `outcome` / `wiring` 三件）。
 *
 * 这里是一份**投影**，与 `LibraryRow` / `CapabilityRow` 同一套待遇：只镜像界面真的
 * 要画的那几栏，不镜像 `prompt`、`graceSeconds`、`effectiveRange` 那些这一屏一个字
 * 都不摆的东西——多镜像一栏就多一处会漂的地方，而漂了没有任何编译器会说话。
 *
 * **但立这份投影的原始理由已经不成立了。** 从前写的是"这个包依赖不到宿主"，那是真的；
 * 而本轮之后**界面依赖得到插件包**（`package.json` 已有 `@topos/plugin-automation`，
 * `automation-draft.ts` 与 `automation-commands.ts` 都在引它的真类型）。也就是说这几栏
 * 现在**引得动权威定义**，留着投影是一个可以重新做的选择，不再是一条硬约束。
 *
 * 合不合并是另一个判断（投影 ≠ 全量副本，它有自己的价值），**本轮没做，如实记在
 * `openspec/changes/topos-plugin-automation/tasks.md` 的「已知口子」里**。
 *
 * ## 时区是**入参**，不是环境
 *
 * 落盘的是 epoch 毫秒（理由在宿主那份文件头里：绝对时间线上的一个点没有夏令时歧义），
 * 本地时刻是这一层算出来的。不显式喂时区就会退回跑这段代码的那台机器，于是一条
 * 「纽约时间九点」的任务在北京的屏幕上写着别的时刻，而两处都不会报错。
 */

import {
  AUTOMATION_APPROVED_MODE_LABELS,
  type AutomationDraft,
  type AutomationTaskFields,
} from './automation-draft.js';

/**
 * 后台服务这一刻的处境。**五档，而 `unknown` 是我们自己那一档。**
 *
 * 前四档是宿主报的（`automation.*` 每一条回执都带着 `scheduler.state`）：
 * `running` 在跑、`stopped` 停了、`unhealthy` 答不上来、`unavailable` 这个版本压根没有。
 * `unknown` 是**还没问过 / 认不出宿主报的那一档**——它必须与 `running` 分得开：
 * 把"不知道"缺省成"在跑"，界面就会在什么都不知道时画出一屏"任务会按时执行"。
 */
export type AutomationServiceState =
  'running' | 'stopped' | 'unhealthy' | 'unavailable' | 'unknown';

export interface AutomationService {
  readonly state: AutomationServiceState;
  /**
   * 宿主写给用户看的那一句，**原样摆出来**。
   *
   * 界面自己另写一句的后果是同一件事有两个说法，而只有宿主那一句知道究竟是哪一档
   * （"这个版本没有" 与 "装了但停了" 在用户那边是两条不同的下一步）。空串即宿主
   * 没给——那时只剩界面自己那半句。
   */
  readonly detail: string;
}

/** 0 = 周日 … 6 = 周六，与宿主 `Weekday` 同一编号。 */
export type AutomationCadence =
  | { readonly unit: 'daily' }
  | { readonly unit: 'weekly'; readonly weekday: number }
  | { readonly unit: 'monthly'; readonly dayOfMonth: number };

export type AutomationTrigger =
  | {
      readonly kind: 'calendar';
      readonly cadence: AutomationCadence;
      readonly at: { readonly hour: number; readonly minute: number };
    }
  | { readonly kind: 'interval'; readonly every: number; readonly unit: 'minutes' | 'hours' }
  | { readonly kind: 'once'; readonly atEpochMs: number }
  | { readonly kind: 'webhook' };

/**
 * 下一次什么时候。**只有宿主算得出**（界面没有游标也没有调度器），因此这一栏是
 * 原样收下的结论，不是这一侧推的。
 *
 * `unknown` 同样是我们自己那一档：老宿主不回这个字段时，"答不上来"不许被画成
 * "不会再有"——后者是一句确定的话，而我们并不确定。
 */
export type AutomationNextRun =
  | { readonly state: 'scheduled'; readonly atEpochMs: number }
  | { readonly state: 'disabled' }
  | { readonly state: 'exhausted' }
  | { readonly state: 'unknown' };

/**
 * 预先批准的档位。**没有「完全访问」那一档**，而且不是漏了：那一档不经沙箱接缝，
 * 沿途一个断言都不会响，而定时任务运行时没人能当场点头（宿主在解析层就拒）。
 */
export type AutomationApprovedMode = 'read-only' | 'workspace-write';

/**
 * **应用未运行期间错过的触发。**
 *
 * 后台服务跟着桌面应用生死，因此总有一段时间没有任何东西在执行定时任务。这一格是
 * 宿主对那段空白的推导（`automation/missed.ts`，只读不写），与本文件其余类型同一套
 * 待遇：**刻意的镜像**，界面依赖不到宿主包。
 *
 * **整格缺席与 `count: 0` 是两回事**，而这一条是这一格上最容易写错、也最贵的一处：
 * 缺席的意思是"这一格答不出来"（宿主说不出空白区间的起点），`0` 的意思是"一次都没
 * 错过"。把前者画成后者，是给用户一句凭空的好消息，而他没有任何办法发现它是假的。
 */
export interface AutomationMissedRuns {
  /** 空白区间的起点：应用最后一次运行到的时刻。 */
  readonly sinceEpochMs: number;
  /** 差集之后还剩几次。**已经排除了那段里其实跑成了的窗口。** */
  readonly count: number;
  /**
   * 这些窗口里**最近那个本该触发的时刻**；一次都没错过时缺席。
   *
   * **缺席时不许拿 0 顶上**：0 是 1970 年，摆到屏幕上是一句自信的假话。
   */
  readonly latestEpochMs?: number | undefined;
  /**
   * 宿主那侧的枚举被截断了——**更早的窗口同样错过了，只是没数进去**。
   *
   * 界面据它把"错过 N 次"说成"至少 N 次"。少了这一格，一次长停机会得到一个看着
   * 精确、其实封顶的数字，而屏幕上没有任何一处说得出它是封顶的。
   */
  readonly truncated: boolean;
}

export interface AutomationTaskView {
  readonly modelProfileId?: string | undefined;
  readonly executionKind?: 'script' | undefined;
  readonly bindingKind?: 'new' | 'persistent' | 'existing' | undefined;
  /** 列表回执携带的真实任务内容；旧回执缺席时不补造。 */
  readonly prompt?: string | undefined;
  readonly taskId: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly timeZone: string;
  readonly trigger: AutomationTrigger;
  readonly nextRun: AutomationNextRun;
  readonly approvedMode: AutomationApprovedMode;
  /** 「允许读取网页」。**缺席即关**——老宿主不回这一格时，屏幕上与从前逐字节相同。 */
  readonly networkRead?: boolean | undefined;
  /** 绑到哪个工作区。**不给即没绑**，那不是缺陷，是任务自己的形态。 */
  readonly workspaceId?: string | undefined;
  /**
   * 应用未运行期间错过了几次。**不给即这一格答不出来**（老宿主不回它、或它读不到
   * 心跳），那时屏幕上什么都不摆——不是摆一个 0。
   */
  readonly missedRuns?: AutomationMissedRuns | undefined;
}

export type AutomationRunStatus = 'claimed' | 'succeeded' | 'failed' | 'skipped';

export interface AutomationRunView {
  readonly target?: { readonly workspaceId: string; readonly sessionId: string } | undefined;
  readonly taskId: string;
  /**
   * 当时那一份任务叫什么。**取自记录自带的快照**，不是拿 id 现去任务表里查：
   * 运行记录是审计不是配置的镜子，一次改名不该把过去半年的记录一起改写；
   * 何况任务删掉之后记录还在，那时任务表里根本查不到。
   */
  readonly taskName: string;
  /** 幂等键，兼作这一行的标识：同一个任务、同一个窗口只会有一条。 */
  readonly windowKey: string;
  readonly at: number;
  readonly status: AutomationRunStatus;
  readonly detail?: string | undefined;
}

export interface AutomationSnapshot {
  readonly service: AutomationService;
  readonly tasks: readonly AutomationTaskView[];
  readonly runs: readonly AutomationRunView[];
  /**
   * 这一次读**没读成**时那句话（原样来自宿主）。空串即读成了。
   *
   * 它与 `tasks` 为空**必须分得开**：读不出来时摆「还没有定时任务」，等于把一次故障
   * 画成一片正常的空白，而用户的下一步完全不同。
   */
  readonly error: string;
}

/**
 * 编辑页此刻的处境。**给了即这一屏在编辑，那时列表让位。**
 *
 * 草稿住在这里而不是编辑页里，因为编辑页是个**自足的受控组件**：值进、变更出。
 * 谁拿着那份值，谁就得同时拿着"保存"与"这一条是新的还是已有的"，否则保存那一下
 * 说不出该往哪个标识上写。
 */
export interface AutomationEditing {
  /** 草稿拥有者分配的真实身份，保存返回时用于定位同一条记录。 */
  readonly taskId: string;
  /** 正在编辑的那一份。**整格不给即没在编辑**，那时这一屏是列表。 */
  readonly draft: AutomationDraft;
  /** 这一条是不是盘上已经有的。新建与编辑在屏幕上要分得开。 */
  readonly existing: boolean;
  /**
   * 上一次保存**成功了**，且草稿从那以后没被改过。
   *
   * 它只说"配置记下来了"，**不说这条任务会不会跑**——后者取决于此刻后台服务在不在，
   * 归主面板那一格（`AutomationServiceNotice`）说。
   */
  readonly saved: boolean;
  readonly onChange: (next: AutomationDraft) => void;
  /**
   * 保存。**交回落盘后那一份**给编辑页刷新草稿（回执读不出来时交回 `null` = 不刷新）。
   * 被拒时同样交回 `null`，草稿原样留着让用户改一格重试，理由落在 `actionError` 上。
   */
  readonly onSubmit: (task: AutomationTaskFields) => Promise<AutomationTaskFields | null>;
  /** 回到列表。 */
  readonly onClose: () => void;
}

/**
 * 这一屏能对宿主做的事。**不给即不摆那个入口**——摆一个点了必然失败的按钮更糟。
 */
export interface AutomationPort extends AutomationSnapshot {
  readonly onRunNow?: ((taskId: string) => void) | undefined;
  readonly runningTaskId?: string | undefined;
  /** 重新取一次。 */
  readonly onRefresh?: (() => void) | undefined;
  /** 新建一条。**编辑页那一侧接上之后才有**，见 `AutomationPane` 的注释。 */
  readonly onNew?: ((seed?: Partial<AutomationDraft>) => void) | undefined;
  /** 打开某一条来编辑。**它会去问宿主要完整的那一份**，不是拿列表这一份将就。 */
  readonly onEdit?: ((taskId: string) => void) | undefined;
  /** 删掉某一条。**确认由这一屏问**（不可撤销），这个口子被调用时就是真删。 */
  readonly onDelete?: ((taskId: string) => void) | undefined;
  /**
   * 直接启用 / 停用某一条，不必进编辑页。
   *
   * **实现这个口子的人必须走 `read` → 改一格 → `save` 那一趟**：列表这一份
   * （`AutomationTaskView`）没有 `prompt`、没有 `graceSeconds`、没有 `effectiveRange`、
   * 间隔触发也没有相位锚点，拿它去 `save` 就是用户"顺手停一下"把自己文档里那四格
   * 清空了，而屏幕上、盘上、日志里都不会有一个字。
   */
  readonly onSetEnabled?: ((taskId: string, enabled: boolean) => void) | undefined;
  readonly editing?: AutomationEditing | undefined;
  /**
   * 打开 / 保存 / 删除这三件事里**最近那一次没成的原因**（原样来自宿主）。空串即没有。
   *
   * 与 `error` 分开：那一格说的是"这一页读不出来"，因此它一出现列表就整个让位；
   * 这一格说的是"您刚才那一下没成"，而屏幕上其余东西仍然是真的——把后者画成前者，
   * 用户会以为自己的二十条任务全没了。
   */
  readonly actionError?: string | undefined;
}

/**
 * 还没问过宿主时的那一份。
 *
 * **缺省是「说不上来」，不是「在跑」也不是「没在跑」**：前者会让界面在什么都不知道的
 * 时候画出一屏"任务会按时执行"，后者则是一句我们同样没有依据的断言。
 */
export function emptyAutomation(): AutomationSnapshot {
  return { service: { state: 'unknown', detail: '' }, tasks: [], runs: [], error: '' };
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

const RUN_STATUS_LABELS: Record<AutomationRunStatus, string> = {
  claimed: '执行中',
  succeeded: '已完成',
  failed: '失败',
  /** **「跳过」不是失败**：错过的窗口按规矩不补跑，而"跳过了"这件事必须留痕。 */
  skipped: '已跳过',
};

export function runStatusLabelOf(status: AutomationRunStatus): string {
  return RUN_STATUS_LABELS[status];
}

/**
 * 档位名**读那张唯一的表，这里一个字都不另写**。
 *
 * 这里从前有一份自己的 `APPROVED_MODE_LABELS`：用户在编辑页选定的那一档，回到列表
 * 卡片上看到的是另一个名字，而两份实现各自都"对"，没有任何一处会报错。最终定的那
 * 两个词与它们的理由在 `sandbox-labels.ts` 上。
 */
export function approvedModeLabelOf(mode: AutomationApprovedMode): string {
  return AUTOMATION_APPROVED_MODE_LABELS[mode];
}

/**
 * 卡片与详情上「执行权限」那一格的值。**判据只有这一处**：开启「允许读取网页」时并入档位名
 * 之后，不另起一行、不加标记；关闭时就是档位名本身（`topos-automation-network-read` design §2.3）。
 * 档位名照旧只读 {@link approvedModeLabelOf} 那张唯一的表。
 */
export function executionScopeLabelOf(
  mode: AutomationApprovedMode,
  networkRead: boolean | undefined,
): string {
  const label = approvedModeLabelOf(mode);
  return networkRead === true ? `${label} · 可读取网页` : label;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 一个绝对时刻在**某个时区**下写成 `YYYY-MM-DD HH:mm`。
 *
 * 自己拼而不是交给 `toLocaleString`：后者的分隔符随 ICU 版本与语言标签变，同一份用例
 * 在两台机器上会给出两个字符串。这里只取 `formatToParts` 的那几格数字，格式由我们定。
 *
 * **时区名认不出时退回本机**，而不是让 `RangeError` 冒到渲染里：这一串来自盘上一份
 * 用户手工改得动的 JSON，一次拼写错误不该让整个「定时任务」白屏。
 */
function localStampOf(atEpochMs: number, timeZone: string): string {
  const parts = timedParts(atEpochMs, timeZone);
  const pick = (type: string): string => parts.find((one) => one.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`;
}

function timedParts(atEpochMs: number, timeZone: string): readonly Intl.DateTimeFormatPart[] {
  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  };
  try {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone }).formatToParts(
      new Date(atEpochMs),
    );
  } catch {
    return new Intl.DateTimeFormat('en-US', options).formatToParts(new Date(atEpochMs));
  }
}

/**
 * 一周里的那一天**认不出就不猜**。
 *
 * 这一格从前写的是 `WEEKDAYS[cadence.weekday] ?? WEEKDAYS[0]`：一个越界的值被画成
 * 「周日」，而那是用户从没选过的一天。写回那条路早就不这么干了
 * （`automation-commands.ts` 的 `asCadenceFields` 认不出就一个字都不交，它的注释里
 * 逐字写着为什么），显示这条一直还在猜。
 *
 * **猜一个错的星期几比空着更坏**：屏幕上摆出来的是一句完整、自信、且没有任何办法
 * 被识破的假话——用户会照着它安排自己的一周。这里因此退回一句说得出自己答不上来
 * 的话；他据它打开这条任务，编辑页那一格会当场把它标出来
 * （`automation-draft.ts` 的 `collectCadenceIssues`）。
 *
 * **这条今天不可达，那不是留着它的理由。** 列表走 `listTasks()`，一份坏文档在解析层
 * 就被整份拒了（fail-closed），因此越界的 `weekday` 到不了这一层。但没有任何东西挡着
 * 它变可达——宿主某天多回一条容错读出来的任务，这一格就开始撒谎，而沿途零告警。
 */
function weeklyTextOf(weekday: number): string {
  const named = WEEKDAYS[weekday];
  return named === undefined ? '每周（星期无法识别）' : `每${named}`;
}

function cadenceTextOf(cadence: AutomationCadence): string {
  if (cadence.unit === 'weekly') {
    return weeklyTextOf(cadence.weekday);
  }
  if (cadence.unit === 'monthly') {
    return `每月 ${cadence.dayOfMonth} 日`;
  }
  return '每天';
}

/**
 * 一条触发形态说成人话。**这句话只有这一份**——它同时出现在任务列表与运行记录里，
 * 照抄两份的后果是同一条任务在两个地方是两种说法，而两份实现各自都"对"。
 */
export function triggerTextOf(trigger: AutomationTrigger, timeZone: string): string {
  if (trigger.kind === 'interval') {
    return `每 ${trigger.every} ${trigger.unit === 'hours' ? '小时' : '分钟'}`;
  }
  if (trigger.kind === 'once') {
    return `${localStampOf(trigger.atEpochMs, timeZone)}，仅一次`;
  }
  if (trigger.kind === 'webhook') {
    return 'Webhook';
  }
  return `${cadenceTextOf(trigger.cadence)} ${pad2(trigger.at.hour)}:${pad2(trigger.at.minute)}`;
}

/**
 * 「应用未运行期间错过了几次」这一格**该不该摆、摆成什么样**。
 *
 * 交出来的是**结构**而不只是一句话：`bound` 那一格让"确数"与"下界"在屏幕上（以及
 * 在用例里）分得开，而两者合成一种说法的那一刻，一次长停机得到的是一个封顶的数字，
 * 却没有任何一处说得出它是封顶的。
 */
export interface AutomationMissedNotice {
  /** `exact` = 就这么多；`at-least` = 至少这么多（宿主那侧的枚举被截断了）。 */
  readonly bound: 'exact' | 'at-least';
  readonly count: number;
  /** 最近那一次本该触发的时刻，**说不出来即 `null`**——不拿 0 顶上。 */
  readonly latestStamp: string | null;
  /** 摆到屏幕上的那句话。 */
  readonly text: string;
}

/**
 * **摆不出这一格时交回 `null`**，而 `null` 的含义只有一个：这一块整个不画。
 *
 * 两种情形都落在这里，且它们在屏幕上必须是同一种呈现（什么都没有）：
 *
 * - **整格缺席**——宿主答不出来（说不出空白区间的起点）。凭空画一句"错过 0 次"
 *   是一句我们没有依据的好消息。
 * - **`count: 0`**——真的一次都没错过。"错过 0 次"是噪音，不是信息。
 *
 * 它们在**数据**上仍然分得开（一个是 `undefined`，一个是 `0`），只是都不值得占一行字。
 */
export function missedRunsNoticeOf(
  missed: AutomationMissedRuns | undefined,
  timeZone: string,
): AutomationMissedNotice | null {
  if (missed === undefined || missed.count <= 0) {
    return null;
  }
  const bound = missed.truncated ? 'at-least' : 'exact';
  const latestStamp =
    missed.latestEpochMs === undefined ? null : localStampOf(missed.latestEpochMs, timeZone);
  const counted =
    bound === 'at-least' ? `至少错过 ${missed.count} 次执行` : `错过 ${missed.count} 次执行`;
  const when = latestStamp === null ? '' : `，最近一次计划于 ${latestStamp}`;
  return {
    bound,
    count: missed.count,
    latestStamp,
    text: `应用未运行期间${counted}${when}，这些不会补执行。`,
  };
}

/** 列表行那一格：Webhook 任务没有"下一次"，摆它的触发方式。 */
export function listNextTextOf(task: AutomationTaskView): string {
  return task.trigger.kind === 'webhook'
    ? triggerTextOf(task.trigger, task.timeZone)
    : nextRunTextOf(task.nextRun, task.timeZone);
}

/** 下一次什么时候。四档各是一句话，**"停用"与"不会再有"不许合成一句**。 */
export function nextRunTextOf(next: AutomationNextRun, timeZone: string): string {
  if (next.state === 'scheduled') {
    return localStampOf(next.atEpochMs, timeZone);
  }
  if (next.state === 'disabled') {
    return '已停用，不会自动运行';
  }
  if (next.state === 'exhausted') {
    return '不会再有下一次';
  }
  return '暂时无法确定';
}
