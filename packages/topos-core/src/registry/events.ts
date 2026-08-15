/**
 * 三域事件分发。
 *
 * | 域 | 语义 | 用途 |
 * |---|---|---|
 * | `session` | 追加进日志的**持久事实** | 事实必须在重载后存活 |
 * | `agent` | 携带活的 agent | 观察或拦截**在飞**的工作 |
 * | `capability` | 挂策略与适配器到接缝 | 不引入 import 循环就能加策略 |
 *
 * 两种派发语义：
 *
 * - **串行**：监听器依次执行完，异步监听器被逐个等待。用于"通知"——事实已经发生，
 *   谁也拦不住，但落盘顺序必须确定。
 * - **瀑布**：监听器拿到 `next()`，不调用即中断链条且默认处理不发生；调用则委托给下一环。
 *   这是拦截器链，审批、压缩触发、工作项注入、异常分级全挂在这里，**不动主循环一行**。
 *
 * 会话域禁止瀑布：既成事实不该给人中途拦下的机会。要拦，拦在事实产生之前。
 */
import { createDisposer, type Disposer } from './disposer.js';

export const EVENT_DOMAINS = ['session', 'agent', 'capability'] as const;
export type EventDomain = (typeof EVENT_DOMAINS)[number];

export const EVENT_MODES = ['serial', 'waterfall'] as const;
export type EventMode = (typeof EVENT_MODES)[number];

/** 定义的非泛型部分：诊断入口只需要这些，不必被泛型逆变堵死。 */
export interface EventDescriptor {
  readonly domain: EventDomain;
  readonly name: string;
  readonly mode: EventMode;
}

/**
 * 幽灵字段一律写成函数型，令类型参数**不变（invariant）**。
 * 否则两个载荷不同的事件定义会因结构相同而互相兼容，派发的类型精确性立刻失效。
 */
export interface SerialEventDefinition<P> extends EventDescriptor {
  readonly mode: 'serial';
  readonly payloadType?: (value: P) => P;
}

export interface WaterfallEventDefinition<P, R> extends EventDescriptor {
  readonly mode: 'waterfall';
  readonly payloadType?: (value: P) => P;
  readonly resultType?: (value: R) => R;
}

export type SerialListener<P> = (payload: P) => void | Promise<void>;

/**
 * 瀑布拦截器。`R` 同时决定同步与异步：`R = void` 是同步链，
 * `R = Promise<X>` 就是可 `await next()` 的异步链（审批即属此类）。
 */
export type WaterfallInterceptor<P, R> = (payload: P, next: () => R) => R;

/** 限定名 = `域/事件名`。同名事件因此不会跨域串台。 */
export function qualifiedName(definition: EventDescriptor): string {
  return `${definition.domain}/${definition.name}`;
}

/** 声明一个串行事件。 */
export function defineEvent<P>(domain: EventDomain, name: string): SerialEventDefinition<P> {
  return { domain, name, mode: 'serial' };
}

export const WATERFALL_IN_SESSION_CODE = 'WATERFALL_NOT_ALLOWED_IN_SESSION';

/**
 * 声明一个瀑布事件。会话域被拒绝——持久事实一旦发生就不可撤回，
 * 允许拦截等于允许"日志里有、现实中没有"，这正是重放要防的漂移。
 */
export function defineWaterfall<P, R>(
  domain: EventDomain,
  name: string,
): WaterfallEventDefinition<P, R> {
  if (domain === 'session') {
    throw new Error(
      `[${WATERFALL_IN_SESSION_CODE}] 会话域（session）的事件是既成事实，不能定义成瀑布事件："${name}"。`,
    );
  }
  return { domain, name, mode: 'waterfall' };
}

export const EVENT_MODE_CONFLICT_CODE = 'EVENT_MODE_CONFLICT';

/** 同一限定名被定义成两种派发语义。这一定是笔误，不该靠"按先来的算"糊过去。 */
export class EventModeConflictError extends Error {
  readonly code = EVENT_MODE_CONFLICT_CODE;
  readonly event: string;

  constructor(definition: EventDescriptor, registered: EventMode) {
    super(
      `事件 "${qualifiedName(definition)}" 已按 ${registered} 语义注册，` +
        `不能再以 ${definition.mode} 语义使用。`,
    );
    this.name = 'EventModeConflictError';
    this.event = qualifiedName(definition);
  }
}

export interface EventBus {
  /** 订阅串行事件，返回撤销句柄。 */
  on<P>(definition: SerialEventDefinition<P>, listener: SerialListener<P>): Disposer;
  /** 接入瀑布事件的拦截器链，返回撤销句柄。 */
  use<P, R>(
    definition: WaterfallEventDefinition<P, R>,
    interceptor: WaterfallInterceptor<P, R>,
  ): Disposer;
  /** 串行派发：按注册顺序逐个执行完。监听器抛错向上传播，不静默吞。 */
  emit<P>(definition: SerialEventDefinition<P>, payload: P): Promise<void>;
  /** 瀑布派发：`fallback` 是链条走完后的默认处理；无人委托到底则它不执行。 */
  run<P, R>(definition: WaterfallEventDefinition<P, R>, payload: P, fallback: () => R): R;
  listenerCount(definition: EventDescriptor): number;
}

/** 用对象身份而非函数身份存放监听器：同一个函数可以重复注册，各自可独立撤销。 */
interface ListenerEntry {
  readonly listener: unknown;
}

interface Bucket {
  readonly mode: EventMode;
  readonly entries: ListenerEntry[];
}

export function createEventBus(): EventBus {
  const buckets = new Map<string, Bucket>();

  const bucketOf = (definition: EventDescriptor): Bucket => {
    const key = qualifiedName(definition);
    const existing = buckets.get(key);
    if (existing === undefined) {
      const created: Bucket = { mode: definition.mode, entries: [] };
      buckets.set(key, created);
      return created;
    }
    if (existing.mode !== definition.mode) {
      throw new EventModeConflictError(definition, existing.mode);
    }
    return existing;
  };

  const attach = (definition: EventDescriptor, listener: unknown): Disposer => {
    const bucket = bucketOf(definition);
    const entry: ListenerEntry = { listener };
    bucket.entries.push(entry);
    return createDisposer(() => {
      const index = bucket.entries.indexOf(entry);
      if (index >= 0) {
        bucket.entries.splice(index, 1);
      }
    });
  };

  return {
    on<P>(definition: SerialEventDefinition<P>, listener: SerialListener<P>): Disposer {
      return attach(definition, listener);
    },

    use<P, R>(
      definition: WaterfallEventDefinition<P, R>,
      interceptor: WaterfallInterceptor<P, R>,
    ): Disposer {
      return attach(definition, interceptor);
    },

    async emit<P>(definition: SerialEventDefinition<P>, payload: P): Promise<void> {
      const bucket = bucketOf(definition);
      // 先快照，避免派发途中新增的监听器收到本次事件；再逐个复核，
      // 让派发途中被撤销的监听器当场失效——两条一起才是"撤销即刻生效"。
      for (const entry of [...bucket.entries]) {
        if (bucket.entries.includes(entry)) {
          await (entry.listener as SerialListener<P>)(payload);
        }
      }
    },

    run<P, R>(definition: WaterfallEventDefinition<P, R>, payload: P, fallback: () => R): R {
      const bucket = bucketOf(definition);
      const chain = [...bucket.entries];
      const step = (from: number): R => {
        for (let index = from; index < chain.length; index += 1) {
          const entry = chain[index];
          if (entry !== undefined && bucket.entries.includes(entry)) {
            const interceptor = entry.listener as WaterfallInterceptor<P, R>;
            const resume = index + 1;
            return interceptor(payload, () => step(resume));
          }
        }
        return fallback();
      };
      return step(0);
    },

    listenerCount(definition: EventDescriptor): number {
      return buckets.get(qualifiedName(definition))?.entries.length ?? 0;
    },
  };
}
