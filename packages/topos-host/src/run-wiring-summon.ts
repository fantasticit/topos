/**
 * 装配里**召唤**那一支：这次会话带着谁、换成谁的人格、交给运行贡献的召唤事实。
 *
 * 引用是开放的 `{ provider, id }`（硬切 C6-3 / G4）：专家包由平台自己解释（人格取主理人），
 * 其余问提供方；提供方不在运行、条目不存在都当场抛（`summon.ts` 的 `resolveSummon`）。
 * 被召唤的是一组时，协作物化归提供方自己的运行贡献（它从 `PluginRunContext.summon` 读到引用）。
 */
import type { AgentDefinition, LoadedExpertPackage } from '@topos/core';
import { EXPERT_PACKAGE_SUMMON_PROVIDER, type SummonRef } from '@topos/core/protocol';
import type { PluginRunSummon } from '@topos/plugin-node-api';

import { HostError } from './errors.js';
import type { WiringInput } from './run-wiring-types.js';
import { readSessionSummon, writeSessionSummon } from './session-summon.js';
import { resolveSummon } from './summon.js';
import {
  externalRuntimeProfileOf,
  runtimeNotRoutedCopy,
  summonRuntimeMessage,
} from './summon-external-runtime.js';

/** 这次会话召唤了谁，以及它带来的人格。 */
export interface SummonFacts {
  readonly ref: SummonRef | undefined;
  readonly persona: AgentDefinition | undefined;
  /** 召唤的是专家包时的包 id（通用插件运行事实 `selectedExpertPackageId`）。 */
  readonly packageId: string | undefined;
}

/**
 * 这一轮带着谁。**召唤了却召唤不动时不静默**：安静地退回宿主人格的现象是「界面上挂着那枚芯片，
 * 模型收到的却是平台自己」。由外部运行时执行的那一位走到这里只说明会话没绑上那个运行时——
 * 此时继续跑就是主模型顶着它的人设作答，当场拒。
 */
export async function summonFactsOf(
  input: WiringInput,
  packages: readonly LoadedExpertPackage[],
): Promise<SummonFacts> {
  const ref = await readSessionSummon(input.workspace, input.sessionId);
  if (ref === undefined) {
    return { ref: undefined, persona: undefined, packageId: undefined };
  }
  const resolution = await resolveSummon(input.host, input.workspace, ref, packages);
  if (resolution.runtimeBinding !== undefined) {
    throw new HostError(
      'SUMMON_RUNTIME_NOT_BOUND',
      summonRuntimeMessage(
        runtimeNotRoutedCopy(externalRuntimeProfileOf(ref.id, resolution.runtimeBinding)),
      ),
    );
  }
  return {
    ref,
    persona: resolution.persona,
    packageId: ref.provider === EXPERT_PACKAGE_SUMMON_PROVIDER ? ref.id : undefined,
  };
}

/**
 * 交给运行贡献的召唤事实。改选入口**只落状态，不另记一条留痕**（`summon-log.ts` 那条裁决：
 * 那条事件回答的是「用户召唤了谁」，而运行期改选是模型自己的一次工具调用，已以工具调用与
 * 结果落在同一条日志里）；改选前照样过召唤闸，下一轮装配生效。
 */
export function runSummonOf(input: WiringInput, facts: SummonFacts): PluginRunSummon {
  return Object.freeze({
    ...(facts.ref === undefined ? {} : { current: facts.ref }),
    async select(next: SummonRef | undefined): Promise<void> {
      if (next !== undefined) {
        await resolveSummon(input.host, input.workspace, next);
      }
      await writeSessionSummon(input.workspace, input.sessionId, next);
    },
  });
}
