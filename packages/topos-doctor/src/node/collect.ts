/**
 * 三项探测跑一遍。
 *
 * **一份运行时，三项事实共用。** 各开各的话，沙箱那一项探的可能是一棵目录树里的
 * 接缝，而技能那一项去的是另一个——两句都对，合起来解释不通。运行时由调用方
 * 装配并负责释放：**组合根是唯一把接缝具体化的地方**，探测不该自己 `new` 一份。
 */
import type { SandboxEnforcement, ProcessContext } from '@topos/core';

import type { DoctorFacts, SettingSources } from '../facts.js';

import { probeEndpoint, type EndpointProbe } from './endpoint.js';
import { probeSandbox } from './sandbox.js';
import { probeSkills, type SkillLister } from './skills.js';

export interface DoctorProbeInput {
  /** 已经装好的进程上下文。**由调用方持有并负责释放**。 */
  readonly runtime: ProcessContext;
  readonly userId: string;
  readonly workspaceId: string;
  readonly requiredEnforcement: SandboxEnforcement;
  /** 已经解析好的端点。解析归调用方，探测归这里（design D5）。 */
  readonly endpoint: {
    readonly baseUrl: string | undefined;
    readonly missing: readonly string[];
    readonly sources: SettingSources;
  };
  readonly probeEndpoint?: EndpointProbe | undefined;
  readonly timeoutMs?: number | undefined;
  /**
   * 技能怎么列。**必填，由组合根给**（理由见 `skills.ts` 的 `SkillLister`）：
   * 本包不认识任何插件，而"这个工作区有哪些技能"的唯一答案在技能插件里。
   */
  readonly skillsOf: SkillLister;
}

export async function probeDoctor(input: DoctorProbeInput): Promise<DoctorFacts> {
  return {
    endpoint: await probeEndpoint({
      baseUrl: input.endpoint.baseUrl,
      missing: input.endpoint.missing,
      sources: input.endpoint.sources,
      probe: input.probeEndpoint,
      timeoutMs: input.timeoutMs,
    }),
    sandbox: probeSandbox({
      sandbox: input.runtime.sandbox,
      // 探的是这份运行时的数据根：自检要看的正是本机将要用的那棵目录树。
      workspaceRoot: input.runtime.home,
      required: input.requiredEnforcement,
    }),
    skills: await probeSkills({
      runtime: input.runtime,
      userId: input.userId,
      workspaceId: input.workspaceId,
      skillsOf: input.skillsOf,
    }),
  };
}
