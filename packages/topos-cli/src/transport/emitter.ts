/**
 * 一个只够本包用的同步监听器表。
 *
 * 不用 `node:events`：`EventEmitter` 在监听器抛异常时会把异常扔进调用栈，
 * 而传输层的调用栈往往是「解析到一行 → 通知全部监听器」——一个渲染层的 bug
 * 会顺着这条栈把整条链路打断。这里的取舍是**逐个隔离**：某个监听器抛了，
 * 其余的照常收到，异常交给 `onListenerError` 明面上处理，而不是静默吞掉。
 */
export type Listener<T> = (value: T) => void;

export interface Emitter<T> {
  add(listener: Listener<T>): () => void;
  emit(value: T): void;
  readonly size: number;
  clear(): void;
}

export interface EmitterOptions {
  /** 监听器抛异常时的去处。不给则原地重抛（开发期能看见，生产由调用方兜住）。 */
  readonly onListenerError?: (error: unknown) => void;
}

export function createEmitter<T>(options: EmitterOptions = {}): Emitter<T> {
  const listeners = new Set<Listener<T>>();
  return {
    add(listener: Listener<T>): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(value: T): void {
      // 快照后再遍历：监听器在回调里退订是常见写法，直接遍历 Set 会漏掉后续项。
      for (const listener of [...listeners]) {
        try {
          listener(value);
        } catch (error) {
          if (options.onListenerError === undefined) {
            throw error;
          }
          options.onListenerError(error);
        }
      }
    },
    get size(): number {
      return listeners.size;
    },
    clear(): void {
      listeners.clear();
    },
  };
}

/**
 * 「没人听时攒住，首个监听器到来时按序补发」的监听器表。
 *
 * 与 `createLatch` 是同一类问题的两个变体——都是**迟到的订阅者**。那边管的是
 * 只发一次的关闭信号，这边管的是连续到达的数据。
 *
 * 为什么必须补发而不是丢弃：值已经到达本进程、也已经解码成功了，此时丢掉它
 * 没有任何道理。而"订阅晚于第一个值"是**必然**发生的——调用方总得先把传输接
 * 起来，才谈得上订阅它；接起来到订阅之间只要让出过一次事件循环，中间到达的
 * 东西就没了。这类丢失最难查：链路完好、编解码正常，只是那一帧再也不来，
 * 表现为对端永远等一个不会落定的应答。
 *
 * 攒住的值**不设上限**：本表的用途是接住"订阅前的一小段"，若某处长期无人订阅，
 * 那是调用方的缺陷，用静默丢弃去掩盖它只会让缺陷更难发现。
 */
export function createReplayEmitter<T>(options: EmitterOptions = {}): Emitter<T> {
  const inner = createEmitter<T>(options);
  const pending: T[] = [];

  const flush = (): void => {
    // 先取空再逐个发：补发过程中新到的值走正常路径，不会被这一批重复捎带。
    for (const value of pending.splice(0, pending.length)) {
      inner.emit(value);
    }
  };

  return {
    add(listener: Listener<T>): () => void {
      const unsubscribe = inner.add(listener);
      flush();
      return unsubscribe;
    },
    emit(value: T): void {
      if (inner.size === 0) {
        pending.push(value);
        return;
      }
      inner.emit(value);
    },
    get size(): number {
      return inner.size;
    },
    clear(): void {
      inner.clear();
    },
  };
}

/**
 * 「只发一次，且迟到的订阅者也能收到」的信号。
 *
 * 关闭事件必须是这个语义：传输关掉之后才挂上的监听器，如果收不到关闭通知，
 * 就会永远等一个不会来的帧。这是竞态里最难查的一类——它只在慢机器上出现。
 */
export interface Latch<T> {
  add(listener: Listener<T>): () => void;
  settle(value: T): void;
  readonly settled: boolean;
  readonly value: T | undefined;
}

export function createLatch<T>(options: EmitterOptions = {}): Latch<T> {
  const emitter = createEmitter<T>(options);
  let settledValue: T | undefined;
  let settled = false;

  return {
    add(listener: Listener<T>): () => void {
      if (settled) {
        listener(settledValue as T);
        return () => undefined;
      }
      return emitter.add(listener);
    },
    settle(value: T): void {
      if (settled) {
        return;
      }
      settled = true;
      settledValue = value;
      emitter.emit(value);
      emitter.clear();
    },
    get settled(): boolean {
      return settled;
    },
    get value(): T | undefined {
      return settledValue;
    },
  };
}
