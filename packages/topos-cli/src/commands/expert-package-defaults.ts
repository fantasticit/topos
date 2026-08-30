/**
 * **这台部署给专家包成员的工具面**（命令行这一侧）。
 *
 * 与桌面宿主那一份（`topos-host/src/expert-package-defaults.ts`）**逐字相同**，而这
 * 不是复制粘贴的疏忽：清单里没有工具面这一栏（`expert/roster.ts` 的裁决——能在数据
 * 里写下自己的工具面等于白名单不存在），于是知道答案的只能是**装这台机器的人**，
 * 而两个宿主各是一个。抽成共享常量会把「部署级决定」偷偷变成「库的缺省」，
 * 那正好是那条裁决要防的形态。
 *
 * 值取只读那一套（`Read` / `Glob` / `Grep` / `Bash`，加一个「装了就给」的 `Skill`），
 * `mode` 走 `resolveExpertConfig` 的缺省 `read-only`。代价如实说：一个第三方专家团
 * 里的「工程师」在这里写不了文件，它会说「我没有这个工具」——这个方向的失败看得见，
 * 反过来那个方向看不见。
 *
 * command-tool-name: 非数据用法——这里写的是**可移植数据里的白名单**，
 * `resolveExpertConfig` 的 `registeredNameOf` 负责把它对到本机真正注册的那一个
 * （Windows 上是 `PowerShell`）。列两个名字反而会让同一件能力出现两次。
 */
import type { ExpertPackageDefaults, KernelPluginRegistrar } from '@topos/core';

export const EXPERT_PACKAGE_DEFAULTS: ExpertPackageDefaults = Object.freeze({
  tools: Object.freeze(['Read', 'Glob', 'Grep', 'Bash']),
  optionalTools: Object.freeze([]),
});

export function expertPackageDefaults(
  capabilities: KernelPluginRegistrar['capabilities'],
): ExpertPackageDefaults {
  return {
    ...EXPERT_PACKAGE_DEFAULTS,
    optionalTools: [
      ...new Set(
        capabilities.flatMap(({ contribution }) => contribution.expertOptionalTools ?? []),
      ),
    ],
  };
}
