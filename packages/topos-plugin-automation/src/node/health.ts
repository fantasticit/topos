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
import type { HealthReason, HealthVerdict, SupervisionKind } from '@topos/core/health';

import type { AutomationSchedulerStatus } from './wiring.js';

const DIAGNOSTICS = '若反复出现，请在「设置 → 诊断」中查看运行环境检查结果。';
const REOPEN = '请重新打开应用以启动后台服务。';

/**
 * 「它停了就没有东西会把它拉回来」这句后果，只在没接平台自启时说。
 *
 * 没有开机自启的用户必须有答案。这一段是那个答案唯一的载体——不说的话，用户看到的是
 * 一个显示"运行正常"的服务，而它在停下的那一刻就没了，而且不会自己回来。
 *
 * ## 这一句里不许出现「应用」，理由是它对一半用户是假的
 *
 * 它从前写的是「该服务**随应用一同启动**，关闭应用后定时任务将不会执行」。而
 * `supervision` 来自 `supervisionFromArgv`，那个函数只认 `--supervised`——**今天全仓没有
 * 任何一处传这一位**（三平台的自启注册都还没实现，`daemon-autostart.ts` 里 `supported`
 * 恒 `false`），于是 `topos daemon start` 拉起来的那条**也落在 `on-demand`**。命令行那一
 * 侧（`automation-scheduler.ts`）引的就是本文件这份翻译，所以那半句会念给一个从来没打开
 * 过桌面界面的人听。
 *
 * 这半句正是 `781ad8b` 刚从 `SCHEDULER_ABSENT` 里删掉的那一种，当时隔壁这个常量没跟上。
 * 现在两处同一条规矩：**这一层的每一句话都必须对两个组合根同时成立**，指路留给认识自己
 * 界面的那一层。
 *
 * ## 也不说"请设置为随登录自动启动"
 *
 * `rules/user-facing-copy.md` 明禁指向一个不存在的动作，而自启注册三个平台一个都还没
 * 实现——念出来等于叫人去点一个不存在的开关。措辞与 {@link exitedDetail} 的按需那一支
 * 对齐（同一件事只有一个说法）。
 */
const ON_DEMAND_CONSEQUENCE =
  '该服务尚未设置为随登录自动启动：它退出后不会自行恢复，在此期间定时任务不会执行。';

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
 * 这是那个"看得见的降级"：平台机制没接上时，用户读到的不是一句含糊的"服务已停止"，
 * 而是"没有任何东西会自动恢复它"。
 */
function exitedDetail(supervision: SupervisionKind): string {
  const opening = '后台服务已停止运行，定时任务不会按计划执行。';
  if (supervision === 'platform') {
    return `${opening}系统的自动重启未能将其恢复。${REOPEN}${DIAGNOSTICS}`;
  }
  return `${opening}该服务尚未设置为随登录自动启动，因此不会自行恢复。${REOPEN}`;
}

/** 一次判定 → 一句给用户看的话。**入参只要判据那两格**，不要整份读数。 */
export function automationHealthDetail(
  verdict: Pick<HealthVerdict, 'reason' | 'supervision'>,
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
export function automationSchedulerStatusOf(verdict: HealthVerdict): AutomationSchedulerStatus {
  return { state: verdict.state, detail: automationHealthDetail(verdict) };
}
