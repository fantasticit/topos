/**
 * 开机自启注册的**接缝**（tasks 1.5；三平台的真实现是 1.6，不在本轮）。
 *
 * ## 一条硬约束，它比"写什么"要紧得多
 *
 * `@topos/core` 的 `scope/runtime-access.ts` 里，`HOME_ESCAPE_SEGMENTS` 明文挖掉了
 * `Library/LaunchAgents` / `Library/LaunchDaemons` / `.config/systemd/user` /
 * `.config/autostart`，那一组的注释写着理由：「**下次登录持久化执行**」。
 *
 * 自启注册写的就是这几处。**所以那次写入必须由壳（Rust）执行，或走一条明确不经模型
 * 的路径，不得由守护进程内任何 Node 路径做**——否则一次提示注入换来的就是登录持久化
 * 执行，而那份黑名单存在的全部理由正是这个。
 *
 * 撤销同理：一个能删那几个目录里文件的 Node 路径，同样是一个可以被诱导去动别人
 * 持久化条目的能力。因此本文件**一个字节都不落盘**，它只是形状与判定。
 *
 * ## 三平台差在哪（记在这里，1.6 照着做）
 *
 * | 平台 | 机制 | 撤销 | 坑 |
 * | --- | --- | --- | --- |
 * | macOS | launchd（`~/Library/LaunchAgents/*.plist`） | `launchctl bootout` **加**删 plist | 只删文件不反注册，会留一个下次登录报错的幽灵条目 |
 * | Windows | 计划任务 | `schtasks /delete` | —— |
 * | Linux | systemd user unit（`~/.config/systemd/user/*.service`） | `systemctl --user disable --now` **加**删 unit | **没有 `loginctl enable-linger` 的话，unit 在登出时就停**，无人值守当场失效 |
 *
 * ## 本轮交付的是降级，不是实现
 *
 * 三个平台的 `supported` 都是 `false`（还没有任何一处写过那种文件），因此 `revoke()`
 * 的诚实答案是 **`absent`：没有由本产品建立的注册项需要撤销**。认不出的平台是
 * **`unavailable`：无法确认**——那是另一句话，退出码也不同。把两者混成一句，用户就
 * 分不清"没什么可撤"和"撤不掉"。
 *
 * ## 上面那张表就是 1.6 的规格，本文件不再另立一份"事实"结构
 *
 * 这里从前还有一个 `facts()`，交出 `mechanism` / `supported` / `requiresLinger` 三格，
 * **全仓零读者**。撤掉它是刻意的，两条理由：
 *
 *  1. 三格全是 `platform` 的常量函数（`supported` 三平台恒 `false`），据它拼出来的
 *     状态行不是"报告事实"，是绕一层间接把一句写死的话印出来；
 *  2. `requiresLinger` 是**一件还不存在的功能的前置条件**。今天把它念给 Linux 用户
 *     听，等于叫人去为一个谁都不会创建的注册项执行 `loginctl enable-linger`——
 *     `control/rules/user-facing-copy.md` 明禁"指向一个不存在的动作"。
 *
 * 那三条知识一个字都没丢，它们本来就在上面那张表里，而那张表自称是 1.6 的施工图。
 * 留一个没人读的结构体比删掉更坏：它看上去像是接好了的。
 *
 * `AutostartRevokeOutcome` 上从前还有一格 `mechanism`，同样零读者——给用户看的那句话
 * 走 `detail`，退出码走 `status`，机制名在这条路上没有第三个消费者。一并撤掉。
 */

/** 三平台各自的自启机制。**本文件内部用**：它决定 `revoke()` 该说哪一句。 */
type AutostartMechanism = 'launchd' | 'windows-task' | 'systemd-user' | 'unknown';

export type AutostartRevokeStatus =
  /** 撤销成功。 */
  | 'revoked'
  /** 本来就没有由本产品建立的注册项。**这不是失败**。 */
  | 'absent'
  /** 无法确认，也无法撤销。**这是失败**：用户必须知道它可能下次登录还会起来。 */
  | 'unavailable';

export interface AutostartRevokeOutcome {
  readonly status: AutostartRevokeStatus;
  /** 给用户看的一句原因。措辞在 `daemon.ts` 里拼成三段式。 */
  readonly detail: string;
}

export interface AutostartRegistrar {
  /**
   * 撤销注册。**没有配套的 `enable()`**——注册那一次写入按上面那条硬约束归壳，
   * 这个接缝上放一个 `enable()` 就是给下一个人一个"顺手在这儿写了吧"的入口。
   */
  revoke(): Promise<AutostartRevokeOutcome>;
}

const MECHANISM_BY_PLATFORM: Readonly<Partial<Record<NodeJS.Platform, AutostartMechanism>>> = {
  darwin: 'launchd',
  win32: 'windows-task',
  linux: 'systemd-user',
};

const NOT_YET_IMPLEMENTED = '本产品尚未提供开机自启注册，因此没有由本产品建立的注册项需要撤销。';

const UNKNOWN_PLATFORM = '当前操作系统的开机自启方式无法由本命令确认，也无法由它撤销。';

/**
 * 取本平台的注册器。
 *
 * **按平台分派而不是一份通用实现**：三个平台的注册项、撤销动作与坑各不相同
 * （见文件头那张表），一份通用实现只会把差异藏进 `if`，而 1.6 落地时要拆的正是它。
 */
export function autostartRegistrarFor(platform: NodeJS.Platform): AutostartRegistrar {
  const mechanism = MECHANISM_BY_PLATFORM[platform] ?? 'unknown';
  return {
    revoke: () =>
      Promise.resolve(
        mechanism === 'unknown'
          ? { status: 'unavailable', detail: UNKNOWN_PLATFORM }
          : { status: 'absent', detail: NOT_YET_IMPLEMENTED },
      ),
  };
}
