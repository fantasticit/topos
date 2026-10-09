/**
 * 派出 / 等待两张工具卡的**同键吸收卡**（S-APP-11b，design §23.15；照 §23.9「工具卡吸收」）。
 *
 * 两件工具的摘要要把专家标识翻成称呼、把被等的子代理标识回查成称呼，超出平台声明式摘要规格；
 * 于是工具成功完成时由本插件发一张同键展示卡（`key: 'tool:<callId>'` + `absorbsToolCallId`），平台只在
 * 回执 owner 同为本插件时用它替换那张工具卡。称呼解析不出（等待点了一个本插件不认识的标识、派出
 * 没有专家）时不发卡，原工具卡照常显示。
 *
 * 外观取工具 manifest 的同一份身份；摘要逐字沿用迁移前平台摘要表的写法；正文先是派出时的入参
 * （与原工具卡折叠区同一份 JSON）、再是工具结果，展开后两者都在，信息不丢。
 *
 * 卡写成会话扩展事件并封存描述符（`modelProjection: none`），回放由封存描述符还原、不问在线插件。
 * **派出那一张只落日志、不发实时帧**：实时那条链上派出工具卡已由子代理实时卡吸收，再发一张会在屏幕上
 * 多出一块；回放里实时卡不在，由它接替原工具卡。等待那一张实时与日志都发。
 */
import type { AgentEvent } from '@topos/core/protocol';
import { unknownAgentEvent } from '@topos/core/protocol';
import {
  PRESENTATION_FIELD,
  type DisplayBlock,
  type ExtensionDisplay,
} from '@topos/core/extension';
import { TOOLS_POST_EXECUTE, type Disposer, type RunContext, type SessionEvent } from '@topos/core';

import { SUBAGENT_START_TOOL, SUBAGENT_WAIT_TOOL } from './tools.js';
import { SUBAGENT_TOOL_CARD_EVENT } from './wire.js';

/** 两件工具的身份：与 manifest `declares.tools` 逐字相同（用例比对）。 */
export const TOOL_CARD_IDENTITY: Readonly<
  Record<string, { readonly title: string; readonly icon: string; readonly tone: string }>
> = {
  [SUBAGENT_START_TOOL]: { title: '派出 Agent', icon: 'users-round', tone: 'violet' },
  [SUBAGENT_WAIT_TOOL]: { title: '等待 Agent', icon: 'hourglass', tone: 'violet' },
};

/** 摘要上限，与平台工具卡同一个数。 */
const SUMMARY_LIMIT = 80;
/** 入参正文上限，与平台工具卡折叠区同一个数。 */
const ARGS_LIMIT = 2_000;
/** 不点名时的等待摘要。 */
const ALL = '全部';

function stringOf(input: unknown, key: string): string | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const value = (input as Readonly<Record<string, unknown>>)[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function clamp(value: string): string {
  return value.length <= SUMMARY_LIMIT ? value : `${value.slice(0, SUMMARY_LIMIT - 1)}…`;
}

function argsTextOf(input: unknown): string {
  if (typeof input !== 'object' || input === null || Object.keys(input).length === 0) {
    return '';
  }
  const text = JSON.stringify(input, null, 2);
  return text.length <= ARGS_LIMIT ? text : `${text.slice(0, ARGS_LIMIT - 1)}…`;
}

/** 摘要。给不出称呼即 `undefined`（不发卡）。 */
function summaryOf(
  name: string,
  input: unknown,
  titleOf: (key: string) => string | undefined,
): string | undefined {
  if (name === SUBAGENT_START_TOOL) {
    const expert = stringOf(input, 'expert');
    const title = expert === undefined ? undefined : titleOf(expert);
    if (title === undefined || title === '') {
      return undefined;
    }
    const task = stringOf(input, 'task')?.split('\n')[0]?.trim() ?? '';
    return clamp(task === '' ? title : `${title} · ${task}`);
  }
  if (name === SUBAGENT_WAIT_TOOL) {
    const id = stringOf(input, 'id');
    if (id === undefined) {
      return ALL;
    }
    const title = titleOf(id);
    return title === undefined || title === '' ? undefined : clamp(title);
  }
  return undefined;
}

/**
 * 一张吸收卡的描述符。`titleOf` 对派出是「专家标识 → 称呼」，对等待是「子代理标识 → 称呼」；
 * 解析不出即不发卡。
 */
export function toolCardDisplayOf(input: {
  readonly callId: string;
  readonly name: string;
  readonly input: unknown;
  readonly output: string;
  readonly titleOf: (key: string) => string | undefined;
}): ExtensionDisplay | undefined {
  const identity = TOOL_CARD_IDENTITY[input.name];
  const summary =
    identity === undefined ? undefined : summaryOf(input.name, input.input, input.titleOf);
  if (identity === undefined || summary === undefined) {
    return undefined;
  }
  const args = argsTextOf(input.input);
  const blocks: DisplayBlock[] = [
    ...(args === '' ? [] : [{ kind: 'text' as const, text: args, format: 'plain' as const }]),
    ...(input.output === ''
      ? []
      : [{ kind: 'text' as const, text: input.output, format: 'plain' as const }]),
  ];
  return {
    ...identity,
    key: `tool:${input.callId}`,
    absorbsToolCallId: input.callId,
    summary,
    initiallyExpanded: false,
    ...(blocks.length === 0 ? {} : { blocks }),
  };
}

/** 封存描述符的会话事件：回放只读它，不查询在线插件；不进模型。 */
export function toolCardEvent(callId: string, display: ExtensionDisplay): SessionEvent {
  return {
    type: 'extension',
    extType: SUBAGENT_TOOL_CARD_EVENT,
    payload: { callId },
    modelProjection: { version: 1, kind: 'none' },
    uiPresentation: { version: 1, kind: 'descriptor', descriptor: display },
  };
}

function liveFrameOf(display: ExtensionDisplay): AgentEvent {
  return unknownAgentEvent(SUBAGENT_TOOL_CARD_EVENT, {
    type: SUBAGENT_TOOL_CARD_EVENT,
    [PRESENTATION_FIELD]: display,
  });
}

/** 挂到本次运行的执行后拦截点：两件工具成功完成时发吸收卡。返回撤销句柄。 */
export function attachSubagentToolCards(input: {
  readonly run: RunContext;
  readonly emit: ((event: AgentEvent) => void) | undefined;
  /** 专家标识 → 称呼（与子代理卡同一个解析器）。 */
  readonly expertTitleOf: (expert: string) => Promise<string | undefined>;
  /** 子代理标识 → 卡片上用过的称呼。 */
  readonly subagentTitleOf: (id: string) => string | undefined;
}): Disposer {
  const { run } = input;
  const bus = run.session.workspace.process.registry.events;
  return bus.use(TOOLS_POST_EXECUTE, async (payload, next) => {
    const outcome = await next();
    const name = payload.call.name;
    if (
      payload.runId !== run.runId ||
      (name !== SUBAGENT_START_TOOL && name !== SUBAGENT_WAIT_TOOL) ||
      outcome.status !== 'ok'
    ) {
      return outcome;
    }
    try {
      const expert = stringOf(payload.call.input, 'expert');
      const expertTitle =
        name === SUBAGENT_START_TOOL && expert !== undefined
          ? await input.expertTitleOf(expert)
          : undefined;
      const display = toolCardDisplayOf({
        callId: payload.call.callId,
        name,
        input: payload.call.input,
        output: outcome.result.output,
        titleOf: (key) => (name === SUBAGENT_START_TOOL ? expertTitle : input.subagentTitleOf(key)),
      });
      if (display !== undefined) {
        await run.session.log.append([toolCardEvent(payload.call.callId, display)]);
        if (name === SUBAGENT_WAIT_TOOL) {
          input.emit?.(liveFrameOf(display));
        }
      }
    } catch {
      // 吸收卡只是一层呈现：发不出来就保留原工具卡，不改变工具的结局。
    }
    return outcome;
  });
}
