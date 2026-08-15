/**
 * `src/registry/` —— 能力接缝注册表与三域事件分发。
 *
 * 手写实现，不引任何 IoC/DI 框架（design D3）：需要的只有服务注册与解析、
 * 可撤销的注册、三域事件分发含瀑布语义。等真要开放三方插件市场时再评估换成成熟 IoC——
 * 那时接口已稳定，迁移成本反而更低。
 */
import { createEventBus, type EventBus } from './events.js';
import { createServiceRegistry, type ServiceRegistry } from './registry.js';

export * from './disposer.js';
export * from './events.js';
export * from './registry.js';

/** 一个运行时实例的注册面：接缝在左，事件在右，两者互不知晓。 */
export interface ToposRegistry {
  readonly services: ServiceRegistry;
  readonly events: EventBus;
}

export function createRegistry(): ToposRegistry {
  return { services: createServiceRegistry(), events: createEventBus() };
}
