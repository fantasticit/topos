/**
 * **部署方缺省的可写集合**：两个宿主共用的那一份判断。
 *
 * 各写一份的下场不报错，只是命令行与桌面在同一台机器上对"能写哪儿"给出不同答案，
 * 而那种分叉只在用户抱怨"命令行里装得上依赖、客户端里装不上"时才现形。
 */
export interface DefaultWritableRootsInput {
  readonly platform: NodeJS.Platform | string;
  /** 用户主目录。**已解析的绝对路径**（`ProcessContext.homedir`）。 */
  readonly homedir: string;
}

/**
 * 缺省额外可写根：**整个用户主目录，Windows 上除外**。
 *
 * ## 为什么要放开它
 *
 * 只给工作区与临时区的话，最普通的开发任务整个跑不起来：`npm install` 要写
 * `~/.npm`、pip 要写 `~/.cache`、cargo 要写 `~/.cargo`。一个都写不了，而失败形态是
 * 一句 `EPERM` 加一条 `chown` 建议——模型于是去试 `sudo`（沙箱里没有），试不成
 * 就停在那里报"沙箱不允许"。用户实测记下的原话是「沙箱的机制导致正常的任务都
 * 无法执行」。
 *
 * ## 放开它**没有**顺手放掉什么
 *
 * `.topos` 那几个落点（捆绑 Node、插件树、会话日志这条审计链、引导文件、含明文
 * 密钥的系统配置）由 `createToolSuite` 无条件挖成禁区，`Bash` 与 `Write` 两条路
 * 都拦得住。主目录**之外**（`/usr`、`/etc`、别人的家目录）仍在边界外。
 *
 * ## 为什么 Windows 上是空的
 *
 * 那个后端的受限令牌启动器**命令行只接受一个工作区**，表达不了第二个可写根，
 * 于是它对任何额外根都当场 `INVALID_WRITABLE_ROOT`（`windows-acl.ts` 写着为什么
 * 静默丢掉更坏）。在那儿传主目录不是"放宽失败"，是**把命令工具整个打死**。
 * 因此这里如实返回空——Windows 上这条放宽还没有落地的办法，而不是假装有。
 */
export function defaultWritableRootsFor(input: DefaultWritableRootsInput): readonly string[] {
  return input.platform === 'win32' ? [] : [input.homedir];
}
