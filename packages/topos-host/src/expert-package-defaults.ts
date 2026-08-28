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
 * ## 交付那两件是例外，理由与上面那条不冲突
 *
 * 上面那条守的是「不许改别人的东西」。**交付不是改别人的东西**：落点由运行时决定
 * （模型碰不到路径）、名字过两道闸、内容进的是内容寻址的资料库。
 *
 * 不给它们的代价实测过：一队人做调研，两位成员的产出被截断、工作项落 `failed`。
 * 因为成员**根本没有产出的通道**——一份长报告只有一条路能回来，就是塞进模型的输出
 * （写黑板、或由 `lastAssistantText` 取最后一段），而两处都受单次输出上限管，
 * 长产出必然在半路断掉。那个方向的失败同样**看不见**：用户看到的是"这个模型不行"。
 *
 * **它们与沙箱那道闸是两件事**：有工具不等于写得进去。只读成员能真的落盘，靠的是
 * 组合根把交付目录作为 `extraWritableRoots` 交下去（`MemberStarterOptions.extraWritableRoots`）。
 * 两样缺一样，交付就只是一件调用了必然失败的工具——而那正是这里最不该造出来的东西。
 *
 * 放在 `optionalTools`（「装了就给」那一栏）而不是硬要求：产物那一块是插件
 * （`@topos/plugin-artifact`），一个没装它的部署不该因为两行工具名就让整个专家包起不来
 * ——与 `Skill` 那一条逐字同一个理由。
 *
 * command-tool-name: 非数据用法——这里写的是**可移植数据里的白名单**，与八份内置
 * 专家资产逐字同一种写法：`resolveExpertConfig` 的 `registeredNameOf` 负责把它对到
 * 本机真正注册的那一个（Windows 上是 `PowerShell`）。在这里列两个名字反而会让同一
 * 件能力在工具表里出现两次。
 */
import { ARTIFACT_DRAFT_TOOL_NAME, ARTIFACT_PUBLISH_TOOL_NAME } from '@topos/plugin-artifact';
import type { ExpertPackageDefaults } from '@topos/core';

export const EXPERT_PACKAGE_DEFAULTS: ExpertPackageDefaults = Object.freeze({
  tools: Object.freeze(['Read', 'Glob', 'Grep', 'Bash']),
  /*
   * **`Skill` 走「装了就给」那一栏**：它随 `@topos/plugin-skill` 外置了，而一个
   * 没装那个插件的部署不该因为一行工具名就让整个专家包起不来（`optionalTools`
   * 上那段裁决逐字适用）。内置的八个专家把它写在同一栏里。
   *
   * **交付那两件同栏同理由**（产物那一块是 `@topos/plugin-artifact`），为什么给见文件头。
   * 名字从常量来，不手抄：改了工具名而这里没跟上，得到的是一条
   * `expert-unknown-capability`——整个专家包起不来，而错误信息指着一个用户没写过的名字。
   */
  optionalTools: Object.freeze(['Skill', ARTIFACT_PUBLISH_TOOL_NAME, ARTIFACT_DRAFT_TOOL_NAME]),
});
