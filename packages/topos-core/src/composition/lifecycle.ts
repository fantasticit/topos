/**
 * 作用域生命周期：四层上下文共用的失效判定。
 *
 * design §2 的四层（user → workspace → session → run）在这里落成**只向上引用**的
 * 对象链。层级错配是长程任务泄漏的主要来源，本模块用两条规则把它排除在设计之外：
 *
 *  1. **上层不持有下层**。上层没有下层的引用，就没有"忘记从集合里摘掉"这回事——
 *     一个不再被使用的运行上下文自然被回收，不需要任何人记得去删它。
 *  2. **失效向上问，不向下推**。`disposed` 沿引用链向上递归：上层关闭后下层
 *     立刻失效，而这个传播**不需要上层知道下层存在**。若反过来做成"上层通知下层"，
 *     上层就必须持有下层，恰好违反第 1 条。
 *
 * 代价要说清楚：上层 `dispose()` 不会中止下层已经在飞的异步工作，只会让它下一次
 * 检查时失败。真正的中止信号在运行层（`RunContext.signal`），由启动那次运行的
 * 调用方负责触发——谁开的谁关，是这套分层唯一的使用约定。
 */
import { createDisposer } from '../registry/disposer.js';

import { CompositionError } from './errors.js';

export const SCOPE_LEVELS = ['process', 'workspace', 'session', 'run'] as const;

export type ScopeLevel = (typeof SCOPE_LEVELS)[number];

/** 四层上下文的公共面。上下文对象本身即满足它，不必再包一层。 */
export interface Lifecycle {
  readonly level: ScopeLevel;
  /** 自身已关闭，**或**任一上层已关闭。 */
  readonly disposed: boolean;
  /** 幂等：清理发生在异常路径上，没人保证只调一次。 */
  dispose(): void;
}

export interface LifecycleInput {
  readonly level: ScopeLevel;
  /** 上层作用域；进程层没有上层。 */
  readonly parent?: Lifecycle | undefined;
  /** 本层自己创建的东西的清理动作——**只拆自己创建的**，不越界拆别人的。 */
  readonly teardown?: (() => void) | undefined;
}

export function createLifecycle(input: LifecycleInput): Lifecycle {
  const { level, parent, teardown } = input;
  const dispose = createDisposer(() => teardown?.());
  return {
    level,
    get disposed(): boolean {
      return dispose.disposed || (parent?.disposed ?? false);
    },
    dispose,
  };
}

/**
 * 在用一个作用域做事之前确认它仍然有效。
 *
 * 失效即抛错，不静默降级：半拆状态下继续工作会写出一半属于旧上下文、
 * 一半属于新上下文的数据，事后无从分辨。
 */
export function assertActive(context: Lifecycle, action: string): void {
  if (context.disposed) {
    throw new CompositionError(
      'CONTEXT_DISPOSED',
      `${context.level} 作用域已关闭（自身或某个上层），无法${action}。`,
    );
  }
}
