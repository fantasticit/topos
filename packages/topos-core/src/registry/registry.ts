/**
 * 能力接缝注册表。
 *
 * 一个接缝（seam）有三个角色：**Service Definition** 声明接口、**Service Provider** 实现它、
 * **Consumer** 使用它。注册表只管中间那一环——注册与解析，不做构造、不做生命周期、不做依赖图。
 * 这是刻意的（design D3）：需要的只有"注册 / 解析 / 可撤销"，为此引入 IoC 框架是拿一个
 * 运行时黑箱换三十行代码。
 *
 * 解析规则：**优先级高者胜，同优先级下后注册者胜**。后者让"临时覆盖"成为一次注册加一次撤销，
 * 撤销后自动回落到先前的提供方——测试替身、远程沙箱切换、插件装饰全靠这个性质。
 */
import { createDisposer, type Disposer } from './disposer.js';

/** 定义的非泛型部分：用于 `has` 这类不关心具体接口的入口，避免泛型逆变把调用点堵死。 */
export interface ServiceDescriptor {
  /** 接缝标识，全局唯一。同一 id 的多次注册属于同一个接缝。 */
  readonly id: string;
  /** 供人阅读的说明，出现在解析失败的报错里。 */
  readonly description: string;
}

export interface ServiceDefinition<T> extends ServiceDescriptor {
  /**
   * 幽灵字段：只承载类型，运行时永不赋值。
   * 写成函数型是为了让 `T` **不变（invariant）**——否则 `ServiceDefinition<A>` 与
   * `ServiceDefinition<B>` 结构相同而互相兼容，`resolve` 的类型精确性立刻失效。
   */
  readonly providerType?: (value: T) => T;
}

/** 声明一个接缝。返回值的类型参数决定了此后 `register` / `resolve` 两端的形状。 */
export function defineService<T>(id: string, description: string): ServiceDefinition<T> {
  return { id, description };
}

export interface RegisterOptions {
  /** 大者优先；缺省 0。同优先级下后注册者优先。 */
  readonly priority?: number;
}

export const SERVICE_UNAVAILABLE_CODE = 'SERVICE_UNAVAILABLE';

/**
 * 解析不到提供方。
 *
 * 不返回 `undefined` 让调用点自己判：能力缺失是**配置错误**，越早炸越好；
 * 确实允许缺失的地方用 `tryResolve` 显式表态。
 */
export class ServiceUnavailableError extends Error {
  readonly code = SERVICE_UNAVAILABLE_CODE;
  readonly serviceId: string;

  constructor(definition: ServiceDescriptor) {
    super(
      `能力接缝 "${definition.id}"（${definition.description}）当前没有提供方：` +
        '可能从未注册，也可能注册已被撤销。',
    );
    this.name = 'ServiceUnavailableError';
    this.serviceId = definition.id;
  }
}

export interface ServiceRegistry {
  /** 注册一个提供方，返回可撤销该次注册的句柄。 */
  register<T>(definition: ServiceDefinition<T>, provider: T, options?: RegisterOptions): Disposer;
  /** 解析当前胜出的提供方；无提供方时抛 {@link ServiceUnavailableError}。 */
  resolve<T>(definition: ServiceDefinition<T>): T;
  /** 允许缺失时用这个：无提供方返回 `undefined`。 */
  tryResolve<T>(definition: ServiceDefinition<T>): T | undefined;
  has(definition: ServiceDescriptor): boolean;
  /** 列出该接缝全部在册提供方，优先级从高到低。 */
  providers<T>(definition: ServiceDefinition<T>): readonly T[];
  /** 仍有提供方的接缝标识，按标识升序——用于诊断与启动自检。 */
  readonly registeredIds: readonly string[];
}

interface Registration {
  readonly provider: unknown;
  readonly priority: number;
  /** 全局递增的注册序号，用于在同优先级内判定"谁更晚"。 */
  readonly order: number;
}

/** 优先级高者胜；打平则后注册者胜。 */
function outranks(candidate: Registration, incumbent: Registration): boolean {
  if (candidate.priority !== incumbent.priority) {
    return candidate.priority > incumbent.priority;
  }
  return candidate.order > incumbent.order;
}

export function createServiceRegistry(): ServiceRegistry {
  const buckets = new Map<string, Registration[]>();
  let sequence = 0;

  const bucketOf = (id: string): Registration[] => {
    const existing = buckets.get(id);
    if (existing !== undefined) {
      return existing;
    }
    const created: Registration[] = [];
    buckets.set(id, created);
    return created;
  };

  const winner = (id: string): Registration | undefined => {
    let best: Registration | undefined;
    for (const current of buckets.get(id) ?? []) {
      if (best === undefined || outranks(current, best)) {
        best = current;
      }
    }
    return best;
  };

  return {
    register<T>(
      definition: ServiceDefinition<T>,
      provider: T,
      options?: RegisterOptions,
    ): Disposer {
      const bucket = bucketOf(definition.id);
      sequence += 1;
      const entry: Registration = {
        provider,
        priority: options?.priority ?? 0,
        order: sequence,
      };
      bucket.push(entry);
      return createDisposer(() => {
        const index = bucket.indexOf(entry);
        if (index >= 0) {
          bucket.splice(index, 1);
        }
      });
    },

    resolve<T>(definition: ServiceDefinition<T>): T {
      const entry = winner(definition.id);
      if (entry === undefined) {
        throw new ServiceUnavailableError(definition);
      }
      // 唯一的类型断言：异构容器无法在运行时保留 T，定义本身是这里的类型凭据。
      return entry.provider as T;
    },

    tryResolve<T>(definition: ServiceDefinition<T>): T | undefined {
      const entry = winner(definition.id);
      return entry === undefined ? undefined : (entry.provider as T);
    },

    has(definition: ServiceDescriptor): boolean {
      return winner(definition.id) !== undefined;
    },

    providers<T>(definition: ServiceDefinition<T>): readonly T[] {
      const bucket = buckets.get(definition.id) ?? [];
      return [...bucket]
        .sort((left, right) => (outranks(right, left) ? 1 : -1))
        .map((entry) => entry.provider as T);
    },

    get registeredIds(): readonly string[] {
      return [...buckets.entries()]
        .filter(([, bucket]) => bucket.length > 0)
        .map(([id]) => id)
        .sort();
    },
  };
}
