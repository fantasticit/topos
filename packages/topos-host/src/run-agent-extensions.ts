import type { AgentExtension } from '@topos/core/extension';
import { subagentAgentExtension } from '@topos/plugin-subagent';
import { teamAgentExtension } from '@topos/plugin-team';
import { workAgentExtension } from '@topos/plugin-work';

import type { ToposHost } from './host.js';

/**
 * **`host` 留着不用是刻意的。**
 *
 * 这里曾经有第四项：运行干预的协作认领源，它要从宿主上取那个进程级 broker。撤掉
 * 运行干预之后本函数不再需要宿主，但签名不改——两个调用点（产线与用例）都按它
 * 传参，而"少一个入参"这件事与本次撤销毫无关系。下一个往这张表里加东西的人多半
 * 还要它。
 */
export function runAgentExtensionsFor(host: ToposHost): readonly AgentExtension[] {
  void host;
  return [workAgentExtension(), subagentAgentExtension(), teamAgentExtension()];
}
