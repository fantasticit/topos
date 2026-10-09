/**
 * 工作项工具卡的**吸收卡**（design §23.9「工具卡吸收」，S-APP-09）。
 *
 * `work_update` / `work_waive` / `work_query` 的摘要要回查标题、翻中文状态词，超出 G2 U4 的声明式
 * 规格；用户裁决改用 G2 已有的吸收原语：三件工具成功完成时，owner 发一张同键展示卡
 * （`key: 'tool:<callId>'` + `absorbsToolCallId`），平台只在回执 owner 与卡片 owner 相同时用它
 * 替换那张工具卡。回查不到标题（工作项已删除、不在本会话可见范围）而摘要又需要标题时不发卡，
 * 原工具卡照常显示。
 *
 * 卡写成**会话扩展事件**并封存描述符（`uiPresentation: descriptor`，`modelProjection: none`，
 * 不进模型），回放由封存描述符还原、不查询在线插件；插件停用后回放仍显示吸收后的卡。
 */
import type { AgentEvent } from '@topos/core/protocol';
import { PRESENTATION_FIELD, type ExtensionDisplay } from '@topos/core/extension';
import type { Disposer, RunContext, RunInterceptorContext, SessionEvent } from '@topos/core';
import { TOOLS_POST_EXECUTE, combineDisposers } from '@topos/core';

import { STATUS_DISPLAY } from './display-labels.js';
import { workFrame } from './frames.js';
import { TASK_LIST_TITLE } from './presentation.js';
import type { WorkItem, WorkStore } from './types.js';
import { WORK_TOOL_CARD_EVENT } from './wire/events.js';
import type { WorkViewStatus } from './wire/view.js';

/** 摘要需要回查或翻译的那三件。`work_create` 的摘要是入参原文，由 manifest 声明规格。 */
export const ABSORBED_WORK_TOOLS: ReadonlySet<string> = new Set([
  'work_update',
  'work_waive',
  'work_query',
]);

function stringOf(input: unknown, key: string): string | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const value = (input as Readonly<Record<string, unknown>>)[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function statusLabelOf(raw: string | undefined): string | undefined {
  return raw !== undefined && Object.hasOwn(STATUS_DISPLAY, raw)
    ? STATUS_DISPLAY[raw as WorkViewStatus].label
    : raw;
}

/** 摘要：与迁移前 App 摘要表逐字同一套写法。给不出（需要标题却回查不到）即 `undefined`。 */
export function toolCardSummaryOf(
  name: string,
  input: unknown,
  items: readonly WorkItem[],
): string | undefined {
  const id = stringOf(input, 'id');
  const title = id === undefined ? undefined : items.find((item) => item.id === id)?.title;
  const status = statusLabelOf(stringOf(input, 'status'));
  if (name === 'work_update') {
    if (title === undefined) {
      return undefined;
    }
    return status === undefined ? title : `${title} → ${status}`;
  }
  if (name === 'work_waive') {
    return title;
  }
  if (name === 'work_query') {
    return status ?? title;
  }
  return undefined;
}

/** 吸收卡的描述符。外观取工具 manifest 声明的同一份身份，正文是交给模型的那段结果、缺省收起。 */
export function toolCardDisplayOf(input: {
  readonly callId: string;
  readonly name: string;
  readonly input: unknown;
  readonly output: string;
  readonly items: readonly WorkItem[];
}): ExtensionDisplay | undefined {
  const summary = toolCardSummaryOf(input.name, input.input, input.items);
  if (summary === undefined) {
    return undefined;
  }
  return {
    title: TASK_LIST_TITLE,
    icon: 'list-checks',
    tone: 'green',
    key: `tool:${input.callId}`,
    absorbsToolCallId: input.callId,
    summary,
    initiallyExpanded: false,
    ...(input.output === ''
      ? {}
      : { blocks: [{ kind: 'text', text: input.output, format: 'plain' }] }),
  };
}

/** 封存描述符的会话事件：回放只读它，不查询在线插件；不进模型。 */
export function toolCardEvent(callId: string, display: ExtensionDisplay): SessionEvent {
  return {
    type: 'extension',
    extType: WORK_TOOL_CARD_EVENT,
    payload: { callId },
    modelProjection: { version: 1, kind: 'none' },
    uiPresentation: { version: 1, kind: 'descriptor', descriptor: display },
  };
}

function liveFrameOf(display: ExtensionDisplay): AgentEvent {
  const payload: { readonly type: string } & Readonly<Record<string, unknown>> = {
    type: WORK_TOOL_CARD_EVENT,
    [PRESENTATION_FIELD]: display,
  };
  return workFrame(payload);
}

/** 挂到本次运行的执行后拦截点：三件工具成功完成时发吸收卡。返回撤销句柄。 */
export function attachWorkToolCards(
  run: RunContext,
  store: WorkStore,
  events: ((event: AgentEvent) => void) | undefined,
): Disposer {
  const bus = run.session.workspace.process.registry.events;
  return bus.use(TOOLS_POST_EXECUTE, async (payload, next) => {
    const outcome = await next();
    if (
      payload.runId !== run.runId ||
      !ABSORBED_WORK_TOOLS.has(payload.call.name) ||
      outcome.status !== 'ok'
    ) {
      return outcome;
    }
    try {
      const display = toolCardDisplayOf({
        callId: payload.call.callId,
        name: payload.call.name,
        input: payload.call.input,
        output: outcome.result.output,
        items: await store.load(),
      });
      if (display !== undefined) {
        await run.session.log.append([toolCardEvent(payload.call.callId, display)]);
        events?.(liveFrameOf(display));
      }
    } catch {
      // 吸收卡只是一层呈现：发不出来就保留原工具卡，不改变工具的结局。
    }
    return outcome;
  });
}

/**
 * 把吸收卡这条拦截并进工作项注入拦截器：同一次挂载、同一个撤销句柄（不另占一个拦截器座位，
 * manifest 的声明因此不变）。存储取本次运行那一份（与工具、注入同一个实例）。
 */
export function withWorkToolCards(
  attach: (context: RunInterceptorContext) => Disposer | undefined,
  storeFor: (run: RunContext, config: RunInterceptorContext['config']) => WorkStore | undefined,
): (context: RunInterceptorContext) => Disposer | undefined {
  return (context) => {
    const inner = attach(context);
    const store = storeFor(context.run, context.config);
    if (inner === undefined || store === undefined) {
      return inner;
    }
    return combineDisposers(inner, attachWorkToolCards(context.run, store, context.config.events));
  };
}
