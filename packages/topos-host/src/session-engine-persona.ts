/**
 * **点名执行引擎的一句：把这条会话当前召唤的人格交给执行方。**
 *
 * 与主模型同一套召唤解析（`summon.ts` 的 `resolveSummon`）：会话没有召唤就不带；召唤解析不动
 * （提供方不在运行、条目不存在）当场抛，不启动执行方，与主模型那条路同一个判据。平台不认识召唤
 * 的是谁，只把人格的名字与正文原样交出去；分发闸在插件运行时，只交给引擎拥有者。
 *
 * 召唤提供方声明「不由主模型作答」（`unrouted`）只约束主模型那条路：这里是用户明确点名的执行方，
 * 照样交人格，不拒。
 */
import type { PluginSessionPersona } from '@topos/plugin-node-api';

import type { ToposHost } from './host.js';
import { readSessionSummon } from './session-summon.js';
import { resolveSummon } from './summon.js';

export async function sessionPersonaOf(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<PluginSessionPersona | undefined> {
  const workspace = await host.workspaceOf(workspaceId);
  const ref = await readSessionSummon(workspace, sessionId);
  if (ref === undefined) {
    return undefined;
  }
  const persona = (await resolveSummon(host, workspace, ref)).persona;
  return persona === undefined ? undefined : { name: persona.name, instructions: persona.body };
}
