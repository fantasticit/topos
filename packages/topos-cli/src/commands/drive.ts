/**
 * 消费一次运行：帧进、视图事件出、应答帧回（tasks 4.1 / 4.3 / 5.1）。
 *
 * **应答通道的有无在这里分岔，而这是全包最要紧的一个分岔点。**
 *
 * 交互模式下有人可问，`onPrompt` 存在，三种结局（允许 / 拒绝 / 取消）都由用户按出来；
 * 非交互模式下**根本没有通道**，此时结局必须是「不可用」——不是「拒绝」。
 * 两者在协议里是两个值，在这里也必须是两条不同的代码路径：
 * 写成 `onPrompt ?? rejectAll` 那种"省事"的形态，四态设计当场退化成三态，
 * 而无人值守环境从此永远表现得像被人否决过。
 *
 * 本模块不认识 ink，也不认识命令行参数：它只要一根已经接好的客户端传输。
 * 界面与 JSON 打印都是它的**出口**（`onEvent` / `onFrame`），不是它的一部分。
 */
import { createClientFrames } from '@topos/core/protocol';
import type { ReplyPayload, ServerFrame } from '@topos/core/protocol';
import type { KernelPluginRegistrar } from '@topos/core';

import { EMPTY_SUMMARY } from '../view/translate.js';
import { createSessionView } from '../view/session-view.js';
import {
  promptOutcomeOf,
  replyDetailOf,
  replyPayloadOf,
  unavailableReplyOf,
} from '../view/requests.js';
import type {
  PromptAnswer,
  PromptOutcome,
  PromptView,
  RunSummary,
  ViewEvent,
} from '../render/types.js';
import type { RunOutcome } from '../render/types.js';
import type { ClientTransport } from '../transport/types.js';

/** 一次运行留下的事实。退出码只由它算出来（见 `exit.ts`）。 */
export interface RunReport {
  /** 未收到终态时缺省。**这不是"还在跑"**，是"我们不知道它成没成"。 */
  readonly outcome: RunOutcome | undefined;
  readonly errorCode: string | undefined;
  readonly detail: string | undefined;
  readonly summary: RunSummary;
  /** 已呈现到的服务端 seq。 */
  readonly lastSeq: number;
  /** 每次应答的结局，按发生顺序。「不可用」与「拒绝」在这里也是两个值。 */
  readonly prompts: readonly PromptOutcome[];
}

export interface RunDriverOptions {
  readonly eventPresentations?: KernelPluginRegistrar['eventPresentations'] | undefined;
  readonly transport: ClientTransport;
  readonly runId: string;
  readonly now?: () => number;
  /** 视图事件出口：界面或纯文本打印。 */
  readonly onEvent?: (event: ViewEvent) => void;
  /** 原始帧出口：`--json` 模式下按行打印的就是它。 */
  readonly onFrame?: (frame: ServerFrame) => void;
  /**
   * 应答通道。**不给即没有通道**——一切请求以「不可用」收场。
   *
   * 这个可选性不是便利，是语义：命令层才知道自己有没有人可问。
   */
  readonly onPrompt?: (prompt: PromptView) => Promise<PromptAnswer>;
  /**
   * 中断源。**订阅只在这次运行期间有效**：驱动收尾时退订，此后再按中断键，
   * 掐的不会是一条已经收场的运行。
   */
  readonly interrupt?: InterruptSource;
}

/**
 * 中断源：界面按下中断键时通知在跑的那一次运行。
 *
 * **中止是一个帧，不是一个信号量**（见 `serve.ts`）：因此这里唯一要做的事就是
 * 把中断帧发出去，服务端把在等的请求按「已取消」落定、运行以 `interrupted` 收尾。
 * 持续会话与一次性模式的区别不在这条路径上——区别在于**收尾之后谁退出**：
 * 那边是进程，这边只是这一轮。
 */
export interface InterruptSource {
  subscribe(handler: () => void): () => void;
}

interface DriveState {
  outcome: RunOutcome | undefined;
  errorCode: string | undefined;
  detail: string | undefined;
  summary: RunSummary;
  readonly prompts: PromptOutcome[];
}

export function driveRun(options: RunDriverOptions): Promise<RunReport> {
  const frames = createClientFrames({
    runId: options.runId,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const state: DriveState = {
    outcome: undefined,
    errorCode: undefined,
    detail: undefined,
    summary: EMPTY_SUMMARY,
    prompts: [],
  };

  return new Promise<RunReport>((resolve) => {
    let settled = false;
    const view = createSessionView({
      eventPresentations: options.eventPresentations,
      onRequest: (admission) => {
        // 不认识的请求类型：立刻回一个「不可用」。这是协议给出的退路——
        // 我们确实没有能处置它的通道，而那正是那个词的准确含义。
        if (admission.verdict === 'unsupported') {
          send(admission.id, admission.reply);
          state.prompts.push(promptOutcomeOf(admission.reply));
        }
      },
    });

    const emit = (event: ViewEvent): void => {
      if (event.kind === 'run-finished') {
        state.outcome = event.outcome;
        state.errorCode = event.code;
        state.detail = event.detail;
        state.summary = event.summary;
      }
      options.onEvent?.(event);
    };

    const send = (id: string, payload: ReplyPayload): void => {
      options.transport.send(frames.reply(id, payload));
    };

    /** 应答落定：送出帧，再把结局作为一条视图事件补给界面。 */
    const settle = (id: string, payload: ReplyPayload): void => {
      send(id, payload);
      const outcome = promptOutcomeOf(payload);
      state.prompts.push(outcome);
      emit({ kind: 'prompt-closed', id, outcome, detail: replyDetailOf(payload) });
    };

    /** 认领成功才应答。认领不到说明它已经被应答过了，一个请求只应答一次。 */
    const settleClaimed = (prompt: PromptView, payload: ReplyPayload): void => {
      if (view.claim(prompt.id) !== undefined) {
        settle(prompt.id, payload);
      }
    };

    const answer = (prompt: PromptView): void => {
      const ask = options.onPrompt;
      if (ask === undefined) {
        // **没有应答通道**：不是拒绝，是没人可问。这条分支是四态设计的验证场所。
        settleClaimed(prompt, unavailableReplyOf(prompt.body));
        return;
      }
      void ask(prompt).then(
        (given) => {
          settleClaimed(prompt, replyPayloadOf(prompt.body, given));
        },
        () => {
          // 问的过程本身炸了（界面卸载、通道故障）：按取消收场，绝不按允许。
          settleClaimed(prompt, replyPayloadOf(prompt.body, cancelOf(prompt)));
        },
      );
    };

    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      unsubscribeFrame();
      unsubscribeClose();
      unsubscribeInterrupt();
      resolve({
        outcome: state.outcome,
        errorCode: state.errorCode,
        detail: state.detail,
        summary: state.summary,
        lastSeq: view.lastSeq,
        prompts: [...state.prompts],
      });
    };

    const unsubscribeFrame = options.transport.onServerFrame((frame) => {
      options.onFrame?.(frame);
      for (const event of view.ingest(frame)) {
        emit(event);
        if (event.kind === 'prompt-opened') {
          answer(event.prompt);
        }
      }
      if (state.outcome !== undefined) {
        finish();
      }
    });
    // 链路先断而终态没来：如实收在"不知道成没成"上（`outcome` 仍是缺省）。
    const unsubscribeClose = options.transport.onClose(finish);
    // 中断只发帧，**不在这里合成终态**：终态由服务端发回来（`interrupted`），
    // 本端自己编一个，就会出现"界面说中止了、运行还在跑"的错位。
    const unsubscribeInterrupt =
      options.interrupt?.subscribe(() => {
        options.transport.send(frames.interrupt('用户中断'));
      }) ?? ((): void => undefined);
  });
}

function cancelOf(prompt: PromptView): PromptAnswer {
  return prompt.body.kind === 'approval'
    ? { kind: 'approval', choice: 'cancel' }
    : { kind: 'input', outcome: 'cancelled', value: undefined, choiceId: undefined };
}
