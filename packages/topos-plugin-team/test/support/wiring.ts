/**
 * 用例这一侧的**组合根**：把本包接进一次运行要给的那几样凑齐。
 *
 * 抽成一个函数而不是每条用例各写一遍，理由与产线那边一字不差：这几个键分属
 * `AgentConfig` 上的不同槽，漏掉任何一个的后果都**没有现象**——
 *
 *  - 漏 `extensions[TEAM_CONFIG_KEY]`：黑板两件套不装、编排权一次都不判，
 *    而这次运行看上去仍然"带着团队"（提示词标志是另一处算的）；
 *  - 漏 `toolExtensions`：同上，工具表里一条 `blackboard_*` 都没有；
 *  - 漏 `agentExtensions`：成员回来时没人叫醒团长，收场时也没人等他们；
 *  - 漏工作项那两样：编排权的判据是工作项树，没有树就没有"谁的节点"。
 *
 * 让每条用例各拼一遍，第一条忘记某一项的用例会**绿着**测一件没发生的事。
 */
import {
  WORK_CONFIG_KEY,
  workAgentExtension,
  workToolExtension,
  type WorkConfig,
} from '@topos/plugin-work';
import {
  SUBAGENT_CONFIG_KEY,
  subagentAgentExtension,
  type SubagentConfig,
} from '@topos/plugin-subagent';

/*
 * **引本包的入口，不是只引 `runtime.ts`**：`member.wakeup` 的投影规则由 `register.ts`
 * 以 import 副作用注册。只引 `runtime` 的话，那条唤醒事件会被当成记账事实静默跳过——
 * 于是"成员回来把团长叫醒"的用例会红在一个与被测行为毫不相干的地方。
 * 产线那一侧的形态一样：宿主 `import '@topos/plugin-team'`，规则就已经在表里。
 */
import '@/index';

import {
  TEAM_ADMIN_CONFIG_KEY,
  TEAM_CONFIG_KEY,
  teamAgentExtension,
  teamToolExtension,
  teamWorkContribution,
  type TeamAdminRuntimeConfig,
  type TeamRuntimeConfig,
} from '@/runtime';

export interface WiringOptions {
  /** 这一轮带着谁。**不给即单人会话**。 */
  readonly team?: TeamRuntimeConfig | undefined;
  /** 能不能召集与组建。与上面那个装配条件**相反**。 */
  readonly admin?: TeamAdminRuntimeConfig | undefined;
  /** 子代理面。给了才装——「成员不许派子代理」那条禁令要有东西可挡才测得出来。 */
  readonly subagent?: SubagentConfig | undefined;
  /** 工作项面。给 `false` 即整块不装。 */
  readonly work?: WorkConfig | false | undefined;
}

export function wiring(options: WiringOptions = {}) {
  const work = options.work ?? {};
  return {
    extensions: {
      ...(work === false
        ? {}
        : {
            [WORK_CONFIG_KEY]: {
              ...work,
              // 团队那一支执行者与那一道闸**必须与工作项配置写在同一个键里**。
              ...(options.team === undefined ? {} : teamWorkContribution(options.team)),
            },
          }),
      ...(options.team === undefined ? {} : { [TEAM_CONFIG_KEY]: options.team }),
      ...(options.admin === undefined ? {} : { [TEAM_ADMIN_CONFIG_KEY]: options.admin }),
      ...(options.subagent === undefined ? {} : { [SUBAGENT_CONFIG_KEY]: options.subagent }),
    },
    toolExtensions: [workToolExtension(), teamToolExtension()],
    agentExtensions: [workAgentExtension(), subagentAgentExtension(), teamAgentExtension()],
  };
}
