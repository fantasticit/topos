/**
 * 流程里 `[专家:x]` 那一步的**执行体**：工作项被推进到进行中时，把它交给专家 x 去做。
 *
 * 子代理的项有两个来路，执行起来是同一本账（`registry.ts`）：
 *
 *  - `subagent_start`：本包自己建项，建出来就是进行中，派发层不派（`dispatch.ts` 第 1 条）；
 *  - 别处建好、再推进到进行中的项（今天是 `@topos/plugin-workflow` 实例化出来的步骤）：
 *    派发层在「这一次进入」时调执行体，执行体走到这里。
 *
 * 后一条与前一条守**同一道确认闸**（`dispatchRefusalReason`）：用户要求派发前确认时，
 * 流程步骤派出专家也要问——同一个设置在两条路上给出两个答案，用户无从得知哪次会问。
 *
 * **起不来一律抛**：执行体注册表把它报成 `start-failed`，通用回滚把那一项按 CAS 落成
 * `failed`、原因即这里的消息（`stalled-dispatch.ts`）。本模块不写工作项。
 */
import type { InputResponder, ResolvedExpert } from '@topos/core';
import type { WorkItem } from '@topos/plugin-work';

import type { SubagentRegistry } from './registry.js';
import { subagentTaskOf } from './work-attempt.js';
import { dispatchRefusalReason } from './tools.js';
import { subagentParamsOf } from './types.js';

export type SubagentAdopter = (item: WorkItem) => Promise<void>;

export interface SubagentAdopterDeps {
  readonly registry: SubagentRegistry;
  /** 与 `subagent_start` 同一个按名缓存的解析器：专家名不存在时在这里当场失败。 */
  readonly resolveExpert: (name: string) => Promise<ResolvedExpert>;
  readonly ask?: InputResponder | undefined;
  readonly signal?: AbortSignal | undefined;
}

function refusalMessage(expert: string, reason: string): string {
  const head = `用户没有同意由专家「${expert}」执行这一项。`;
  const said = reason === '' ? '先问清用户哪里不对，再' : `用户的说明：${reason}。按这句话`;
  return `${head}${said}用 work_update 改写这一项的 detail，然后带 reopen=true 重开并推进到进行中。`;
}

export function createSubagentAdopter(deps: SubagentAdopterDeps): SubagentAdopter {
  return async (item) => {
    const params = subagentParamsOf(item.assignee);
    if (params === undefined) {
      throw new Error(`工作项 ${item.id} 没有指派给专家，无法交给专家执行。`);
    }
    const resolved = await deps.resolveExpert(params.expert);
    const refused = await dispatchRefusalReason(
      deps,
      params.expert,
      subagentTaskOf(item),
      resolved,
    );
    if (refused !== undefined) {
      throw new Error(refusalMessage(params.expert, refused));
    }
    await deps.registry.adopt(item);
  };
}
