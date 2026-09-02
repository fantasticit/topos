import type { AgentExtension } from '@topos/core/extension';
import { subagentAgentExtension } from '@topos/plugin-subagent';
import { teamAgentExtension } from '@topos/plugin-team';
import { workAgentExtension } from '@topos/plugin-work';

/**
 * 桌面宿主装在一次运行上的扩展。
 *
 * **不吃任何入参**。它一度收一个 `ToposHost`，唯一的用处是给运行干预那条协作认领源取
 * 进程级 broker；那一条撤销之后，留下的三条全是插件导出的零参工厂。撤销时曾想把参数
 * 留着"给下一个人用"，那是投机——真有下一条需要宿主时，按它实际要什么加回来比现在替它
 * 猜一个更准，而一个进来就被丢弃的入参本身就是欠账（还会逼用例造一个 `{} as ToposHost`
 * 的假替身，那种替身今天没人读所以永远不会红）。
 */
export function runAgentExtensionsFor(): readonly AgentExtension[] {
  return [workAgentExtension(), subagentAgentExtension(), teamAgentExtension()];
}
