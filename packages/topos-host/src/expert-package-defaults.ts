/**
 * **这台部署给专家包成员的工具面**（`topos-expert-market` 第 4 步）。
 *
 * ## 为什么这个决定必须由宿主做，而不是由清单做
 *
 * 专家包不能注册工具或放宽权限；agent 文件可以声明工具需求，但那一栏只会进入
 * `optionalTools`，并且最终只能命中本轮已注册的工具。`ExpertConfig.tools` 这份基础
 * 白名单仍由部署给，沙箱模式同样只由部署决定。
 *
 * 于是知道答案的只能是**装这台机器的人**，而在桌面宿主上那个人就是这里。
 *
 * ## 取只读那一套，代价如实说
 *
 * 与内置的 `researcher` 逐字同一套（`Read` / `Glob` / `Grep` / `Bash`），
 * `mode` 走 `resolveExpertConfig` 的缺省 `read-only`。插件工具由各自运行贡献追加。
 *
 * **代价**：一个第三方专家团里的「工程师」在这台机器上写不了文件，他会说
 * 「我没有这个工具」。这个方向的失败**看得见**；反过来那个方向（默认给写入）
 * 看不见——多改掉的文件不会有任何提示，而那份配置来自一个包。
 *
 * `Bash` 在里面不是疏忽：它受沙箱策略管，而 `read-only` 那份策略正是为这种场合
 * 存在的（`resolveExpertSandboxPolicy`）。把它拿掉换不来安全，只换来一个连
 * `ls` 都跑不了的调研员。
 *
 * 插件提供的专家可选工具不再写在这里；各 owner 的运行贡献按当前启用 generation
 * 原子追加，撤销后不会被宿主缺省值复活。
 *
 * command-tool-name: 非数据用法——这里写的是**可移植数据里的白名单**，与八份内置
 * 专家资产逐字同一种写法：`resolveExpertConfig` 的 `registeredNameOf` 负责把它对到
 * 本机真正注册的那一个（Windows 上是 `PowerShell`）。在这里列两个名字反而会让同一
 * 件能力在工具表里出现两次。
 */
import type { ExpertPackageDefaults } from '@topos/core';

export const EXPERT_PACKAGE_DEFAULTS: ExpertPackageDefaults = Object.freeze({
  tools: Object.freeze(['Read', 'Glob', 'Grep', 'Bash']),
  optionalTools: Object.freeze([]),
});
