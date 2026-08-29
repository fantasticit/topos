/**
 * 健康判定：给一份心跳读数 + 一次墙钟读数 + 一条 pid 存活探测，判出后台服务此刻的处境。
 *
 * 本文件是**纯逻辑**：不读盘、不取当前时间、不碰进程。三样输入全是参数——因此这条
 * 判据**不经被判的那个进程**，它卡死到一个字节都答不出来的时候，这里照样得出结论。
 * 这正是 §6.1 要的那条"不经主循环的存活探测"：探的是盘上那份记录与内核里的进程表，
 * 两样都不需要 daemon 参与。
 *
 * ## 三档为什么必须分得开
 *
 * `tasks §1.4` 要求 `status` 区分"没在跑"与"在跑但不健康"。这不是两种说法，是两种
 * **不同的下一步**：前者要把它拉起来，后者要弄清它为什么不动（拉一次只会撞上单实例
 * 互斥）。把后者归成前者，用户会照着一句错的指引反复重试。
 *
 * **任何岔子都不许翻成 `running`。** 读不懂的心跳、探不动的 pid、超出窗口的时刻，
 * 一律往 `unhealthy` 落。无人值守的场景里，"我以为它在跑"是最贵的那种错——它的代价
 * 是一整夜的任务一条都没执行，而屏幕上写着一切正常。
 */
import type { HeartbeatRecord, SupervisionKind } from './record.js';

/** 三档。与 `AutomationSchedulerState` 的后三档同名同义，第四档 `unavailable` 不归这里管。 */
export type HealthState = 'stopped' | 'running' | 'unhealthy';

/**
 * 判成这一档的**机器可读**理由。
 *
 * - `absent`——**没在跑**。两条路进来：没有心跳文件，或者心跳记录自己写着已收场
 *   （`lifecycle: 'closed'`）。后者是关掉应用之后的常态。
 * - `exited`——记录最后写着"我在运行"（`lifecycle: 'running'`），而那个 pid 不在了。
 *   **它是没收场就没的**，也就是说没有任何东西把它拉起来——`supervision` 决定这句话
 *   的下一步。
 * - `unreadable`——文件在、内容读不回来。**不许当成"没在跑"**：真相是不知道。
 * - `beat-stale`——进程在，但连心跳都停了（事件循环被同步代码占死、进程被 STOP）。
 * - `schedule-stale`——**卡死但活着**：心跳照拍，调度不再推进。本块的现场。
 * - `healthy`——两个时刻都在窗口内。
 */
export type HealthReason =
  'absent' | 'exited' | 'unreadable' | 'beat-stale' | 'schedule-stale' | 'healthy';

export const HEALTH_REASONS: readonly HealthReason[] = [
  'absent',
  'exited',
  'unreadable',
  'beat-stale',
  'schedule-stale',
  'healthy',
];

/**
 * 连丢几拍才算停。
 *
 * 一拍可能被 GC、被换页、被系统睡眠吃掉；连着三拍不是抖动。取小了会把健康的服务报成
 * 不健康（而"不健康"在界面上是一句要人处置的话），取大了则拖长发现故障的时间。
 */
export const MISSED_BEATS_BEFORE_STALE = 3;

/** 调度连着几轮不推进才算卡住。理由同上，且调度一轮本来就可能被一次长运行占住。 */
export const MISSED_TICKS_BEFORE_STALE = 3;

/**
 * 一次心跳读数。**"文件不在"与"读不回来"是两件事**，合成一件就丢掉了后一件的全部信息。
 *
 * `present` 里那份记录**已经不再等于"它在跑"**：正常收场留下的终局记录也走这一档，
 * 由 `lifecycle` 分开（理由见 `record.ts` 的 `HeartbeatLifecycle`）。
 */
export type HeartbeatReading =
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'present'; readonly record: HeartbeatRecord };

export interface HealthVerdict {
  readonly state: HealthState;
  readonly reason: HealthReason;
  /**
   * 这一档的理由，**一句可以直接摆给用户看的话**。
   *
   * 与 `AutomationSchedulerStatus.detail` 同一个路子：状态自己带着说辞，界面不必为
   * 每一档各写一份，也就不会出现两处说法不一致。
   */
  readonly detail: string;
  /** 谁负责重启它。读不出心跳时是 `unknown`——**不许猜成已有平台托管**。 */
  readonly supervision: SupervisionKind;
  /** 最后一次成功调度的墙钟；不知道或从未成功过为 `null`。 */
  readonly lastScheduledEpochMs: number | null;
  readonly pid: number | null;
}

export interface HealthInput {
  readonly reading: HeartbeatReading;
  /** 当下的墙钟。**注入**——本模块一个字节的当前时间都不自己取。 */
  readonly nowEpochMs: number;
  /** pid 存活探测。注入，理由同上；判据与 `session-lock.ts` 那份一致（`EPERM` 算活着）。 */
  readonly isProcessAlive: (pid: number) => boolean;
}

const DIAGNOSTICS = '若反复出现，请在「设置 → 诊断」中查看运行环境检查结果。';
const REOPEN = '请重新打开应用以启动后台服务。';

/**
 * 「关掉应用它就停了」这句后果，只在没接平台自启时说。
 *
 * §6.3：拒绝了自启的用户必须有答案。这一段是那个答案唯一的载体——不说的话，
 * 用户看到的是一个显示"运行正常"的服务，而它在下班关掉应用的那一刻就没了。
 */
const ON_DEMAND_CONSEQUENCE = '该服务随应用一同启动，关闭应用后定时任务将不会执行。';

const HEALTHY_BASE = '后台服务运行正常，定时任务将按计划执行。';

const DETAILS: Readonly<Record<Exclude<HealthReason, 'exited' | 'healthy'>, string>> = {
  absent: `后台服务当前未运行，定时任务不会按计划执行。${REOPEN}`,
  unreadable: `无法读取后台服务的运行状态，因此定时任务是否会按时执行当前无法确认。${REOPEN}${DIAGNOSTICS}`,
  'beat-stale': `后台服务的进程仍在，但已停止上报运行状态，定时任务可能不会按计划执行。请退出并重新打开应用以恢复后台服务。${DIAGNOSTICS}`,
  'schedule-stale': `后台服务的进程仍在，但定时任务的调度已停止推进，已到时间的任务不会被执行。请退出并重新打开应用以恢复后台服务。${DIAGNOSTICS}`,
};

/**
 * 退出之后没被拉起来时说什么，取决于**谁本该拉它**。
 *
 * 这就是 §6.2 要的那个"看得见的降级"：平台机制没接上时，用户读到的不是一句含糊的
 * "服务已停止"，而是"没有任何东西会自动恢复它"。
 */
function exitedDetail(supervision: SupervisionKind): string {
  const opening = '后台服务已停止运行，定时任务不会按计划执行。';
  if (supervision === 'platform') {
    return `${opening}系统的自动重启未能将其恢复。${REOPEN}${DIAGNOSTICS}`;
  }
  return `${opening}该服务尚未设置为随登录自动启动，因此不会自行恢复。${REOPEN}`;
}

function detailOf(reason: HealthReason, supervision: SupervisionKind): string {
  if (reason === 'exited') {
    return exitedDetail(supervision);
  }
  if (reason === 'healthy') {
    return supervision === 'on-demand' ? `${HEALTHY_BASE}${ON_DEMAND_CONSEQUENCE}` : HEALTHY_BASE;
  }
  return DETAILS[reason];
}

const STATE_OF: Readonly<Record<HealthReason, HealthState>> = {
  absent: 'stopped',
  exited: 'stopped',
  unreadable: 'unhealthy',
  'beat-stale': 'unhealthy',
  'schedule-stale': 'unhealthy',
  healthy: 'running',
};

function verdict(
  reason: HealthReason,
  supervision: SupervisionKind,
  record: HeartbeatRecord | undefined,
): HealthVerdict {
  return {
    state: STATE_OF[reason],
    reason,
    detail: detailOf(reason, supervision),
    supervision,
    lastScheduledEpochMs: record?.lastScheduledEpochMs ?? null,
    pid: record?.pid ?? null,
  };
}

/**
 * 一个时刻算不算陈旧。
 *
 * **判据是「超过」不是「达到」**：恰好落在窗口边界上的那一拍是准时的那一拍，把它判成
 * 陈旧等于把窗口偷偷缩短一个间隔。负数（记录里的时刻在未来）当作零——时钟被调过、
 * 或跨了夏令时，那不是"服务卡住了"的证据，pid 那一关会管住真正的僵尸。
 */
function stale(
  nowEpochMs: number,
  sinceEpochMs: number,
  intervalMs: number,
  misses: number,
): boolean {
  const age = Math.max(0, nowEpochMs - sinceEpochMs);
  return age > Math.max(0, intervalMs) * misses;
}

/** 判一次。**任何岔子都不会翻成 `running`。** */
export function evaluateHealth(input: HealthInput): HealthVerdict {
  const { reading, nowEpochMs, isProcessAlive } = input;
  if (reading.kind === 'absent') {
    return verdict('absent', 'unknown', undefined);
  }
  if (reading.kind === 'unreadable') {
    return verdict('unreadable', 'unknown', undefined);
  }
  const record = reading.record;
  const { supervision } = record;
  /*
   * **终局标记排在 pid 探测前面**，两条理由：
   *
   *  1. 那才是判据。收场之后进程当然不在了，可它是**正常**不在的——把这一句留给 pid
   *     探测去说，说出来的就是 `exited`（"没收场就没的"），一句假话，且指向排障。
   *  2. 进程号会被系统绕回去分配给别人。真撞上的时候，"pid 活着"是一句关于陌生进程的
   *     事实；让它先说话，一台早就关掉应用的机器会被报成"运行正常"——无人值守场景里
   *     最贵的那种错。
   *
   * `supervision` 照样带出去：这份记录是读得懂的，"不知道"那一档留给读不出心跳的时候。
   */
  if (record.lifecycle === 'closed') {
    return verdict('absent', supervision, record);
  }
  if (!isProcessAlive(record.pid)) {
    return verdict('exited', supervision, record);
  }
  if (stale(nowEpochMs, record.beatEpochMs, record.beatIntervalMs, MISSED_BEATS_BEFORE_STALE)) {
    return verdict('beat-stale', supervision, record);
  }
  // 从未成功调度过时，基线是进程起来的时刻：一个起来很久却一轮都没跑成的服务同样是卡住的。
  const since = record.lastScheduledEpochMs ?? record.startedEpochMs;
  if (stale(nowEpochMs, since, record.scheduleIntervalMs, MISSED_TICKS_BEFORE_STALE)) {
    return verdict('schedule-stale', supervision, record);
  }
  return verdict('healthy', supervision, record);
}
