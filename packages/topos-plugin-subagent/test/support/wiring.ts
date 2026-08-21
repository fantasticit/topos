/**
 * 用例这一侧的**组合根**：把本包接进一次运行要给的那几样凑齐。
 *
 * 抽成一个函数而不是每条用例各写一遍，理由与产线那边一字不差：这几个键分属
 * `AgentConfig` 上的不同槽，漏掉任何一个的后果都**没有现象**——
 *
 *  - 漏 `extensions[SUBAGENT_CONFIG_KEY]`：派生运行扩展整块不装，工具表里一条子代理
 *    工具都没有，模型只会如实回答"我没有派生子代理的能力"；
 *  - 漏 `agentExtensions`：同上，而且连收场时等在飞子代理那一下也没了；
 *  - 漏工作项那两样：子代理的账本就是工作项树，没有树 `createSubagentSuite` 当场抛错。
 *
 * 让每条用例各拼一遍，第一条忘记某一项的用例会**绿着**测一件没发生的事。
 */
import {
  WORK_CONFIG_KEY,
  workAgentExtension,
  workToolExtension,
  type WorkConfig,
} from '@topos/plugin-work';

import { SUBAGENT_CONFIG_KEY, subagentAgentExtension, type SubagentConfig } from '@/runtime';

export interface WiringOptions {
  /** 子代理配置。**不给即整块不装**——对照组用它。 */
  readonly subagent?: SubagentConfig | undefined;
  /** 工作项配置。给 `false` 即连工作项面都不装（子代理因此也起不来）。 */
  readonly work?: WorkConfig | false | undefined;
}

export function wiring(options: WiringOptions = {}) {
  const work = options.work ?? {};
  return {
    extensions: {
      ...(work === false ? {} : { [WORK_CONFIG_KEY]: work }),
      ...(options.subagent === undefined ? {} : { [SUBAGENT_CONFIG_KEY]: options.subagent }),
    },
    toolExtensions: [workToolExtension()],
    agentExtensions: [workAgentExtension(), subagentAgentExtension()],
  };
}
