/**
 * **这台部署给专家包成员的工具面**（`topos-expert-market` 第 4 步）。
 *
 * ## 为什么这个决定必须由宿主做，而不是由清单做
 *
 * 专家包的清单里**没有工具面这一栏**，这是 `expert/roster.ts` 那条裁决：
 * `ExpertConfig.tools` 是白名单，而清单可以来自插件、来自将来的专家市场。能在数据
 * 里写下自己的工具面，等于白名单不存在——与 agent 定义拒收 `tools:` /
 * `ExpertConfig.mode` 拒收 `danger-full-access` 是同一条。
 *
 * 于是知道答案的只能是**装这台机器的人**，而在桌面宿主上那个人就是这里。
 *
 * ## 取只读那一套，代价如实说
 *
 * 与内置的 `researcher` 逐字同一套（`Read` / `Glob` / `Grep` / `Bash`，加一个
 * 「装了就给」的 `Skill`），`mode` 走 `resolveExpertConfig` 的缺省 `read-only`。
 *
 * **代价**：一个第三方专家团里的「工程师」在这台机器上写不了文件，他会说
 * 「我没有这个工具」。这个方向的失败**看得见**；反过来那个方向（默认给写入）
 * 看不见——多改掉的文件不会有任何提示，而那份配置来自一个包。
 *
 * `Bash` 在里面不是疏忽：它受沙箱策略管，而 `read-only` 那份策略正是为这种场合
 * 存在的（`resolveExpertSandboxPolicy`）。把它拿掉换不来安全，只换来一个连
 * `ls` 都跑不了的调研员。
 *
 * command-tool-name: 非数据用法——这里写的是**可移植数据里的白名单**，与八份内置
 * 专家资产逐字同一种写法：`resolveExpertConfig` 的 `registeredNameOf` 负责把它对到
 * 本机真正注册的那一个（Windows 上是 `PowerShell`）。在这里列两个名字反而会让同一
 * 件能力在工具表里出现两次。
 */
import type { ExpertPackageDefaults } from '@topos/core';

export const EXPERT_PACKAGE_DEFAULTS: ExpertPackageDefaults = Object.freeze({
  tools: Object.freeze(['Read', 'Glob', 'Grep', 'Bash']),
  /*
   * **`Skill` 走「装了就给」那一栏**：它随 `@topos/plugin-skill` 外置了，而一个
   * 没装那个插件的部署不该因为一行工具名就让整个专家包起不来（`optionalTools`
   * 上那段裁决逐字适用）。内置的八个专家把它写在同一栏里。
   */
  optionalTools: Object.freeze(['Skill']),
});
