/**
 * 视图事件 → React 状态，中间夹一个按帧合并的闸（design D2.5 纪律③）。
 *
 * 这是整个 TUI 里唯一调用 `setState` 的地方。集中一处，是因为重绘频率是个
 * **全局属性**：只要有一个组件绕过闸门自己订阅事件，合并就白做了——
 * ink 每次状态变化重绘整棵树，一处高频等于全局高频。
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { createCoalescer } from './frame-batch.js';
import { EMPTY_TRANSCRIPT, createLedger, reduceAll } from './model.js';
import type { TranscriptLedger } from './model.js';
import type { TranscriptState, ViewEvent } from './types.js';

/** 事件源。渲染层只要求"能订阅"，不关心事件从哪条传输来。 */
export interface EventSource<E> {
  subscribe(listener: (event: E) => void): () => void;
}

export type ViewEventSource = EventSource<ViewEvent>;

export interface ReducedOptions<S, E> {
  readonly initial: S;
  readonly reduce: (state: S, batch: readonly E[], ledger: TranscriptLedger) => S;
  /** 判断哪些事件不能等下一个合并窗口。 */
  readonly urgent: (event: E) => boolean;
  readonly intervalMs?: number | undefined;
}

/**
 * 事件源 → React 状态的通用形态：**订阅、按帧合并、整批归约**。
 *
 * 抽出来是因为持续会话与一次性运行归约的是不同的状态，而"按帧合并"这件事
 * 一模一样——而它必须只有一处：只要有一个组件绕过闸门自己订阅，合并就白做了。
 */
export function useReduced<S, E>(source: EventSource<E>, options: ReducedOptions<S, E>): S {
  const [state, setState] = useState<S>(options.initial);
  // ledger 不进 state：它记的是"哪些 callId 已结算"这类簿记，
  // 放进 state 会让每一次去重判断都触发一次重绘。
  const ledgerRef = useRef(createLedger());
  const intervalMs = options.intervalMs;
  const reduce = options.reduce;
  const urgent = options.urgent;

  useEffect(() => {
    const coalescer = createCoalescer<E>({
      ...(intervalMs === undefined ? {} : { intervalMs }),
      commit: (batch) => {
        setState((prev) => reduce(prev, batch, ledgerRef.current));
      },
    });
    const unsubscribe = source.subscribe((event) => {
      coalescer.push(event);
      if (urgent(event)) {
        coalescer.flush();
      }
    });
    return () => {
      unsubscribe();
      coalescer.dispose();
    };
  }, [source, intervalMs, reduce, urgent]);

  return state;
}

export interface TranscriptOptions {
  readonly intervalMs?: number;
  /** 思考通道是否展开。**缺省折叠**。 */
  readonly reasoningExpanded?: boolean;
}

/**
 * 需要**立刻可见**、不能等下一个合并窗口的事件。
 *
 * 判据是「用户接下来的动作依赖它」：运行收尾之后进程就要退出了，
 * 攒在闸门里的那一批会随卸载一起丢掉；错误则是用户要据以决定下一步的东西。
 */
function isUrgent(event: ViewEvent): boolean {
  return event.kind === 'run-finished' || (event.kind === 'note' && event.level === 'error');
}

export function useTranscript(
  source: ViewEventSource,
  options: TranscriptOptions = {},
): TranscriptState {
  const state = useReduced<TranscriptState, ViewEvent>(source, {
    initial: EMPTY_TRANSCRIPT,
    reduce: reduceAll,
    urgent: isUrgent,
    intervalMs: options.intervalMs,
  });

  const reasoningExpanded = options.reasoningExpanded ?? false;
  return useMemo(
    () => (state.reasoningExpanded === reasoningExpanded ? state : { ...state, reasoningExpanded }),
    [state, reasoningExpanded],
  );
}
