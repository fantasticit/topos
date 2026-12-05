/** Claude Code 引擎会话（`claude-session.ts`）用的两件小工具：一次性的完成信号与 SDK 的流式输入。 */
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

export interface Deferred {
  readonly promise: Promise<void>;
  readonly settled: boolean;
  resolve(): void;
}

export function deferred(): Deferred {
  let done!: () => void;
  const promise = new Promise<void>((resolve) => {
    done = resolve;
  });
  const state = {
    promise,
    settled: false,
    resolve() {
      state.settled = true;
      done();
    },
  };
  return state;
}

/** SDK 的流式输入：每推一句交出一句；关闭后迭代结束（程序随即收到 EOF）。 */
export class InputQueue implements AsyncIterable<SDKUserMessage> {
  private readonly items: SDKUserMessage[] = [];
  private waiting: ((result: IteratorResult<SDKUserMessage>) => void) | undefined;
  private closed = false;

  public push(item: SDKUserMessage): void {
    const waiting = this.waiting;
    this.waiting = undefined;
    if (waiting !== undefined) {
      waiting({ value: item, done: false });
    } else {
      this.items.push(item);
    }
  }

  public close(): void {
    this.closed = true;
    this.waiting?.({ value: undefined, done: true });
    this.waiting = undefined;
  }

  public [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift();
        if (item !== undefined) {
          return Promise.resolve({ value: item, done: false });
        }
        if (this.closed) {
          return Promise.resolve({ value: undefined, done: true });
        }
        return new Promise((resolve) => {
          this.waiting = resolve;
        });
      },
      return: () => {
        this.close();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}
