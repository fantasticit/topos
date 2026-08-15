/**
 * 界面宿主的替身：**不渲染，只记账**。
 *
 * 用它来验的是接线（循环把哪些东西交给了界面），而不是界面画成什么样——
 * 后者在 `test/render/` 与 `test/commands/repl-tui.test.tsx` 里以真渲染验。
 * 两件事分开，是因为"事件有没有送到界面"与"界面画得对不对"失败起来长得完全不同。
 */
import type { PromptAnswer, PromptView, ViewEvent } from '@/render/types.js';
import type { ReplUiHost, ReplUiHostOptions } from '@/repl/types.js';

export interface FakeReplUi extends ReplUiHost {
  /** 界面收到的视图事件，按序。 */
  readonly events: readonly ViewEvent[];
  /** 界面收到的命令回执（`io.out`）与错误（`io.err`）。 */
  readonly notes: readonly string[];
  readonly errors: readonly string[];
  /** 轮次边界，形如 `start:干活` / `end`。 */
  readonly turns: readonly string[];
  /** 挂载时拿到的选项——横幅、口径、事实取值器都在里面。 */
  readonly options: ReplUiHostOptions;
  /** 按下中断键：通知所有订阅者（真界面里由 Ctrl+C 触发）。 */
  press(): void;
  readonly unmounted: number;
}

export function fakeReplUi(lines: readonly string[], options: ReplUiHostOptions): FakeReplUi {
  const events: ViewEvent[] = [];
  const notes: string[] = [];
  const errors: string[] = [];
  const turns: string[] = [];
  const handlers = new Set<() => void>();
  let cursor = 0;
  let unmounted = 0;

  return {
    events,
    notes,
    errors,
    turns,
    options,
    get unmounted(): number {
      return unmounted;
    },
    readLine: async () => {
      const line = lines[cursor];
      cursor += 1;
      return line;
    },
    io: {
      out: (text) => notes.push(text),
      err: (text) => errors.push(text),
    },
    onEvent: (event) => events.push(event),
    onPrompt: (_prompt: PromptView): Promise<PromptAnswer> =>
      Promise.resolve({ kind: 'approval', choice: 'reject' }),
    onTurnStart: (prompt) => turns.push(`start:${prompt}`),
    onTurnEnd: () => turns.push('end'),
    interrupt: {
      subscribe(handler: () => void): () => void {
        handlers.add(handler);
        return () => handlers.delete(handler);
      },
    },
    press: () => {
      for (const handler of handlers) {
        handler();
      }
    },
    unmount: () => {
      unmounted += 1;
    },
  };
}
