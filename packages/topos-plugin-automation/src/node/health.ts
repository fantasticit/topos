/**
 * 把 `@topos/core/health` 的**判据**翻成「定时任务」这一侧的话：一句给用户看的说明，
 * 以及那句说明外面的四档状态。
 *
 * ## 这一层为什么在这里，而不在 core
 *
 * core 的 `health/index.ts` 自己写着「core 只交判据——**它不认识"定时任务"这个词，
 * 也不该认识**」。而在这一层搬过来之前，隔壁 `verdict.ts` 把这个词硬编进了**七条
 * 用户可见文案**（`ON_DEMAND_CONSEQUENCE`、`HEALTHY_BASE`、`DETAILS` 那四档、
 * `exitedDetail` 的开头）——同一个目录里的自相矛盾，而且**没有任何机检守着它**：
 * 五份领域无关跳闸用例扫的是内置提示词节与内置资产，一份都不扫 `src/`。
 *
 * 于是 core 那边只留 `(state, reason, supervision)` 加两个时刻，句子在这里。
 * 判据是闭集（`HealthReason` 六档），翻译按它穷举，少一档编译不过。
 *
 * ## 也不在两个组合根里各写一份
 *
 * `design.md` §4.2 写的是"翻成四档两个组合根各写一次"，那句话的前提是**当时没有第三
 * 个地方可放**：不能进 core（领域词），而插件包那时还不存在。现在有了，于是这一层
 * 落在这里，两个组合根引同一份。
 *
 * 各写一份会得到什么，本仓已经见过：`SCHEDULER_SILENT` 曾经被抄成两份，前半句逐字
 * 相同、后半句分叉成"请重启应用"与"请退出并重新打开应用"，而用户读到哪一句取决于
 * 是哪一层先答不上来。**抄两份的东西不会被改两份。**
 *
 * ## 组合根手里仍然剩着两件各不相同的事
 *
 * 1. **pid 判据**——本仓有两条方向相反、各自都对的版本（`EPERM` 算活着 / 算陈旧），
 *    core 把它列成必填参数就是不替调用方选边。
 * 2. **探针本身怎么装**——桌面宿主挂在 `ToposHost` 上，命令行是另一回事。
 *
 * 那两件仍归各自的组合根。**只有"这一档该对用户说什么"是一份。**
 */
import type { HealthVerdict, SupervisionKind } from '@topos/core/health';

import type { AutomationSchedulerStatus } from './wiring.js';
import { evaluateSchedulerProgress, type SchedulerProgressReading } from './scheduler-progress.js';

export const AUTOMATION_HEALTH_REASONS = [
  'absent',
  'exited',
  'unreadable',
  'beat-stale',
  'schedule-stale',
  'healthy',
] as const;

export type AutomationHealthReason = (typeof AUTOMATION_HEALTH_REASONS)[number];

export interface AutomationHealthVerdict {
  readonly state: 'stopped' | 'running' | 'unhealthy';
  readonly reason: AutomationHealthReason;
  readonly supervision: SupervisionKind;
}

/**
 * **这一句里不许出现一条界面路径。**
 *
 * 它从前写的是「请在「设置 → 诊断」中查看运行环境检查结果」——那是**桌面界面上的一条
 * 导航路径**，而本文件这份翻译两个组合根都在引：命令行那一侧（`automation-scheduler.ts`
 * → `topos daemon status` 与 `topos automation list`）会把这句话原样念给一个从来没打开过
 * 桌面界面的人听，他手上没有「设置」这个屏幕，更没有那一格「诊断」。
 *
 * 现在只点名**那样东西**（运行环境检查结果），不点名去哪儿看它——两个组合根都拿得出
 * 它（桌面在诊断页，命令行是 `topos doctor`），而"去哪儿看"归认识自己界面的那一层。
 */
const DIAGNOSTICS = '若反复出现，请查看本产品的运行环境检查结果。';

/**
 * 「要发生什么它才会好」。**四档共用一句**，理由与本文件头注第三段一字不差：
 * 抄成几份的东西不会被改成几份。
 *
 * 它从前是「请重新打开应用以启动后台服务。」，同一个毛病：**命令行用户从来没打开过
 * 应用**，那条路对他不存在，而他真正该做的（`topos daemon start`）这句话一个字没说。
 *
 * 于是这里只说**必须发生的那件事**（后台服务得重新起来），不说在哪儿按哪一下。
 * 这不是把话说含糊——「重新启动后台服务」在两个组合根上都是一件真事，而**指路留给
 * 认识自己界面的那一层**：命令行已经在这么做了（`daemon.ts` 的 `status` 在服务没跑时
 * 补一行 `请执行 topos daemon start 启动后台服务。`）。
 *
 * **桌面那一侧与命令行的"仍在跑但已停摆"那几档还没有补上各自的指路**，欠账如实记在
 * `tasks.md` 的「已知口子」里，别在这一层替它们编一条。
 */
const RESTART_NEEDED = '该服务重新启动后，定时任务才会继续执行。';

/**
 * 「它停了就没有东西会把它拉回来」这句后果，只在没接平台自启时说。
 *
 * 没有开机自启的用户必须有答案。这一段是那个答案唯一的载体——不说的话，用户看到的是
 * 一个显示"运行正常"的服务，而它在停下的那一刻就没了，而且不会自己回来。
 *
 * ## 这一句里不许出现「应用」，理由是它对一半用户是假的
 *
 * 它从前写的是「该服务**随应用一同启动**，关闭应用后定时任务将不会执行」。而
 * `supervision` 来自 `supervisionFromArgv`，那个函数只认 `--supervised`——**今天没有任何
 * 一个产线调用点传这一位**（只有几处用例传；三平台的自启注册都还没实现，
 * `daemon-autostart.ts` 只有 `revoke()`、**刻意没有 `enable()`**，三平台一律答
 * 「本产品尚未提供开机自启注册」），于是 `topos daemon start` 拉起来的那条**也落在
 * `on-demand`**。命令行那一
 * 侧（`automation-scheduler.ts`）引的就是本文件这份翻译，所以那半句会念给一个从来没打开
 * 过桌面界面的人听。
 *
 * 这半句正是 `781ad8b` 刚从 `SCHEDULER_ABSENT` 里删掉的那一种，当时隔壁这个常量没跟上，
 * 而再隔壁的 `REOPEN`（「请重新打开应用……」）与那条「设置 → 诊断」的界面路径也一样没跟上
 * ——同一条规矩改了三轮才在本文件里补齐，因此现在由用例扫**每一档**，不再靠人记得。
 *
 * **这一层的每一句话都必须对两个组合根同时成立**，指路留给认识自己界面的那一层。
 *
 * ## 也不说"尚未**设置为**随登录自动启动"
 *
 * `rules/user-facing-copy.md` 明禁指向一个不存在的动作，而"叫人去点一个不存在的开关"
 * 不止有祈使句一种写法：**否定式同样预设了那个开关存在**。「尚未设置为……」读起来就是
 * "有这么一格，你还没打开它"，于是用户去找——而 `daemon-autostart.ts` 上面那张表写得
 * 明白：三个平台的注册**一个都还没实现**，那个接缝上连 `enable()` 都刻意没有（写入
 * `~/Library/LaunchAgents` 一类目录必须由壳执行，理由见那份文件头）。他找不到，
 * 而且找不到的原因不在他身上。
 *
 * 所以这里陈述的是**产品今天的事实**，与 `daemon-autostart.ts` 那句
 * `本产品尚未提供开机自启注册` 同一个口径。**三平台的自启注册（tasks 1.6）落地那天，
 * 这一句必须跟着改**——到那时 `on-demand` 的含义从"本产品没有这个能力"变成"这一次
 * 没走那条路"，两者不是一句话。
 *
 * 措辞与 {@link exitedDetail} 的按需那一支对齐（同一件事只有一个说法）。
 */
const ON_DEMAND_CONSEQUENCE =
  '本产品尚未提供随登录自动启动：该服务退出后不会自行恢复，在此期间定时任务不会执行。';

const HEALTHY_BASE = '后台服务运行正常，定时任务将按计划执行。';

const DETAILS: Readonly<Record<Exclude<AutomationHealthReason, 'exited' | 'healthy'>, string>> = {
  absent: `后台服务当前未运行，定时任务不会按计划执行。${RESTART_NEEDED}`,
  unreadable: `无法读取后台服务的运行状态，因此定时任务是否会按时执行当前无法确认。${RESTART_NEEDED}${DIAGNOSTICS}`,
  'beat-stale': `后台服务的进程仍在，但已停止上报运行状态，定时任务可能不会按计划执行。${RESTART_NEEDED}${DIAGNOSTICS}`,
  'schedule-stale': `后台服务的进程仍在，但定时任务的调度已停止推进，已到时间的任务不会被执行。${RESTART_NEEDED}${DIAGNOSTICS}`,
};

/**
 * 退出之后没被拉起来时说什么，取决于**谁本该拉它**。
 *
 * 这是那个"看得见的降级"：平台机制没接上时，用户读到的不是一句含糊的"服务已停止"，
 * 而是"没有任何东西会自动恢复它"。
 */
function exitedDetail(supervision: SupervisionKind): string {
  const opening = '后台服务已停止运行，定时任务不会按计划执行。';
  if (supervision === 'platform') {
    return `${opening}系统的自动重启未能将其恢复。${RESTART_NEEDED}${DIAGNOSTICS}`;
  }
  // 「尚未**设置为**」那个说法为什么不能留，见 {@link ON_DEMAND_CONSEQUENCE} 上面那一段。
  return `${opening}本产品尚未提供随登录自动启动，因此它不会自行恢复。${RESTART_NEEDED}`;
}

/** 一次判定 → 一句给用户看的话。**入参只要判据那两格**，不要整份读数。 */
export function automationHealthDetail(
  verdict: Pick<AutomationHealthVerdict, 'reason' | 'supervision'>,
): string {
  const { reason, supervision } = verdict;
  if (reason === 'exited') {
    return exitedDetail(supervision);
  }
  if (reason === 'healthy') {
    return supervision === 'on-demand' ? `${HEALTHY_BASE}${ON_DEMAND_CONSEQUENCE}` : HEALTHY_BASE;
  }
  return DETAILS[reason];
}

/**
 * 一次判定 → 「定时任务」这一侧那四档里的一档。
 *
 * **只做映射，不做判断**：三档同名同义原样过去，说明由上面那一份翻。
 *
 * 这个函数**不产出 `unavailable`**：那一档的意思是"本进程压根没有后台服务这东西"，
 * 由**没有装探针**推导出来（`resolveSchedulerStatus`）。装上了探针还答 `unavailable`
 * 会让那句推导变成一句假话。
 */
export function automationSchedulerStatusOf(
  verdict: AutomationHealthVerdict,
): AutomationSchedulerStatus {
  return { state: verdict.state, detail: automationHealthDetail(verdict) };
}

function processVerdictOf(verdict: HealthVerdict): AutomationHealthVerdict | undefined {
  if (verdict.reason === 'schedule-stale' || verdict.reason === 'healthy') {
    return undefined;
  }
  return {
    state: verdict.state,
    reason: verdict.reason,
    supervision: verdict.supervision,
  };
}

export function automationHealthVerdictOf(
  process: HealthVerdict,
  scheduler: SchedulerProgressReading,
  nowEpochMs: number,
): AutomationHealthVerdict {
  const processFailure = processVerdictOf(process);
  if (processFailure !== undefined) {
    return processFailure;
  }
  const common = { supervision: process.supervision } as const;
  if (scheduler.kind === 'absent') {
    return { ...common, state: 'stopped', reason: 'absent' };
  }
  if (scheduler.kind === 'unreadable') {
    return { ...common, state: 'unhealthy', reason: 'unreadable' };
  }
  const state = evaluateSchedulerProgress(scheduler.record, nowEpochMs);
  if (state === 'stopped') {
    return { ...common, state: 'stopped', reason: 'absent' };
  }
  if (state === 'stale') {
    return { ...common, state: 'unhealthy', reason: 'schedule-stale' };
  }
  return { ...common, state: 'running', reason: 'healthy' };
}
