/*
 * **core 的夹具的一份副本**（源头：`packages/topos-core/test/loop/support.ts`，
 * 与 `@topos/plugin-work` / `@topos/plugin-skill` / `@topos/plugin-subagent` 那三份同源）。
 *
 * 为什么是副本而不是引过去：core 的夹具用 `@/` 指自己的 `src`，而本包的 `@/` 指本包的
 * `src`——**一个别名不可能同时指两个包**。vitest 的解析能凑合（运行时按别名换路径），
 * `tsc` 不能：类型检查里 `@/store` 会解析到本包，当场一堆"没有这个导出"。
 *
 * **只抄两个响应构造器，不抄整份 `loop.ts`。** 那一份还带着假工具、循环夹具与真事件流
 * （250 行），而本包的用例一条都用不上——抄过来的每一行都是将来会漂移、且没人守的代码。
 *
 * **代价如实说**：源头变了这份副本会漂移，而没有任何东西会报错。这笔账记在
 * `openspec/changes/topos-pluggable-core/tasks.md` 的「收口后新增的账」里，**还在变大**。
 */
import type { ModelStreamChunk, ModelUsage } from '@core/model/types';

import type { ScriptedAttempt } from './model.js';

const USAGE: ModelUsage = {
  inputTokens: 10,
  outputTokens: 4,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** 一次「说完就收尾」的响应。 */
export function textStep(text: string): ScriptedAttempt {
  return {
    chunks: [
      { type: 'message_start', messageId: 'm-1' },
      { type: 'text_delta', text },
      { type: 'stop', reason: 'end_turn' },
      { type: 'usage', usage: USAGE },
    ],
  };
}

export interface ScriptedCall {
  readonly callId: string;
  readonly name: string;
  readonly input?: unknown;
}

/** 一次「调工具」的响应。可一次给多个调用，用来测并行。 */
export function toolStep(calls: readonly ScriptedCall[]): ScriptedAttempt {
  const chunks: ModelStreamChunk[] = [{ type: 'message_start', messageId: 'm-1' }];
  for (const call of calls) {
    chunks.push({ type: 'tool_call_start', callId: call.callId, name: call.name });
    if (call.input !== undefined) {
      chunks.push({
        type: 'tool_call_input_delta',
        callId: call.callId,
        partialJson: JSON.stringify(call.input),
      });
    }
    chunks.push({ type: 'tool_call_end', callId: call.callId });
  }
  chunks.push({ type: 'stop', reason: 'tool_use' }, { type: 'usage', usage: USAGE });
  return { chunks };
}
