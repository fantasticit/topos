/**
 * 接管动作：请用户本人在浏览器里完成一步（登录、验证码、两步验证），等他在接管卡上作答。
 *
 * - 卡经装配配置里的提问通道（`config.ask`）发出：带 `configuration` 指向本插件的接管卡界面，
 *   `prompt` 与两个选项是界面没加载时的降级呈现（已批文字 16、20、21 加模型原因；17、18）。
 * - 在会话的站点队列之外等待：不进 `SessionSites.withGrant`，也不占内核的会话队列，等待期间
 *   同一会话的别的调用照常进行。只在内核里记为在途（`hold`），等待期间浏览器不被空闲回收。
 * - 时限由本插件定（8 分钟），与调用信号合成一个信号交给通道：到点即撤卡。平台不设时限。
 * - 用户取消不计失败预算（结果自报取消），所以本插件自己刹车：同一会话同一标签页，用户取消
 *   之后再发起接管直接失败、不出卡，直到该标签页有过一次别的成功调用。
 */
import type { InputRequest, InputResponder, ToolResult } from '@topos/core';
import {
  HANDOFF_CANCEL,
  HANDOFF_DONE,
  HANDOFF_INSTRUCTION,
  HANDOFF_TITLE,
  handoffSiteLine,
} from '../copy.js';
import {
  HANDOFF_CANCEL_CHOICE,
  HANDOFF_DONE_CHOICE,
  HANDOFF_SURFACE_ID,
  PLUGIN_ID,
  type HandoffPayload,
} from '../handoff-methods.js';
import type { BrowserKernel } from '../kernel/types.js';
import { browserFailure, handoffCancelled } from './result.js';

/**
 * 等用户作答的时限。长于平台内置提问的两分钟，够登录加两步验证；短于 Codex 桥的工具调用超时
 * 600 秒，否则对方先掐断，结局成了「已取消」而不是「超时」。8 分钟是推荐值，未经用户逐项确认，
 * 依据是用户授权按推荐自主推进（2026-12-03，见 design §13.3），用户可随时改判。
 */
export const HANDOFF_TIMEOUT_MS = 8 * 60_000;

/** 缺省的时限信号；用例换成自己能中止的那一个。 */
export const handoffTimeout = (): AbortSignal => AbortSignal.timeout(HANDOFF_TIMEOUT_MS);

/** 用户取消过接管的标签页，按会话记。进程内，会话结束即忘。 */
export function createHandoffBrake() {
  const sessions = new Map<string, Set<string>>();
  return {
    /** 用户刚在这个标签页上取消了接管。 */
    engage(sessionId: string, tabId: string): void {
      const tabs = sessions.get(sessionId) ?? new Set<string>();
      tabs.add(tabId);
      sessions.set(sessionId, tabs);
    },
    engaged(sessionId: string, tabId: string): boolean {
      return sessions.get(sessionId)?.has(tabId) === true;
    },
    /** 该标签页有过一次别的成功调用。 */
    release(sessionId: string, tabId: string): void {
      sessions.get(sessionId)?.delete(tabId);
    },
    endSession(sessionId: string): void {
      sessions.delete(sessionId);
    },
  };
}

export type HandoffBrake = ReturnType<typeof createHandoffBrake>;

/** 本插件进程内唯一的一份；会话标识本身不重复。 */
export const handoffBrake = createHandoffBrake();

export interface HandoffContext {
  readonly sessionId: string;
  /** 装配配置里的提问通道；这次装配没有时为空。 */
  readonly ask: InputResponder | undefined;
  readonly brake: HandoffBrake;
  readonly deadline: () => AbortSignal;
  readonly kernel: BrowserKernel;
  /** 平台给这次调用的取消信号。 */
  readonly signal: AbortSignal | undefined;
}

export interface HandoffInput {
  readonly tabId: string;
  readonly reason: string;
}

function requestOf(sessionId: string, input: HandoffInput, site: string): InputRequest {
  const payload: HandoffPayload = { sessionId, tabId: input.tabId, site, reason: input.reason };
  return {
    type: 'input',
    prompt: [HANDOFF_TITLE, HANDOFF_INSTRUCTION, handoffSiteLine(site), input.reason].join('\n'),
    configuration: { pluginId: PLUGIN_ID, surfaceId: HANDOFF_SURFACE_ID, payload },
    choices: [
      { id: HANDOFF_DONE_CHOICE, label: HANDOFF_DONE },
      { id: HANDOFF_CANCEL_CHOICE, label: HANDOFF_CANCEL },
    ],
    allowCustom: false,
  };
}

/**
 * 发卡并等作答。用户说做完了答 `'done'`，由调用方在站点队列里取新快照；其余情形给出失败结果。
 * `site` 是这次调用获准的那个站点，原样上卡。
 */
export async function awaitHandoff(
  context: HandoffContext,
  input: HandoffInput,
  site: string,
): Promise<'done' | ToolResult> {
  const { sessionId, ask, brake, kernel, signal } = context;
  if (brake.engaged(sessionId, input.tabId)) {
    return browserFailure('BROWSER_HANDOFF_DECLINED');
  }
  if (ask === undefined) {
    return browserFailure('BROWSER_HANDOFF_UNAVAILABLE');
  }
  const deadline = context.deadline();
  const waiting = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
  const reply = await kernel.hold(() =>
    ask(requestOf(sessionId, input, site), { signal: waiting }),
  );
  if (signal?.aborted === true) {
    // 运行被停止：结局由分发层按取消信号认定。
    return browserFailure('BROWSER_CANCELLED');
  }
  if (reply.outcome === 'answered' && reply.choiceId === HANDOFF_DONE_CHOICE) {
    return 'done';
  }
  if (reply.outcome === 'unavailable') {
    return browserFailure('BROWSER_HANDOFF_UNAVAILABLE');
  }
  if (reply.outcome === 'cancelled' && deadline.aborted) {
    return browserFailure('BROWSER_HANDOFF_TIMEOUT');
  }
  brake.engage(sessionId, input.tabId);
  return handoffCancelled();
}
