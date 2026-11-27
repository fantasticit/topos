import type { PluginControlContribution } from '@topos/plugin-node-api';

/**
 * **平台 control 契约的唯一判据**（`api: 'topos.platform-control.v1'`，由 `controlContribution` 产出）。
 *
 * 注册期（`activatePlugin`）与调用期（宿主的 control RPC / 插件间调用）共用这一份：
 * 不带契约标记的 control 曾被宿主当成「旧式」贡献执行并拿到宿主全量对象；硬切后它在激活时即被拒，
 * 而不是悄悄注册成功、到调用时才报「不可用」。
 */
export function isPlatformControlContribution(value: unknown): value is PluginControlContribution {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Readonly<Record<string, unknown>>;
  return (
    record.api === 'topos.platform-control.v1' &&
    Array.isArray(record.methods) &&
    record.methods.every((method) => typeof method === 'string') &&
    typeof record.handle === 'function' &&
    (record.modelSlots === undefined ||
      (Array.isArray(record.modelSlots) &&
        record.modelSlots.every((slot) => typeof slot === 'string'))) &&
    (!('dataScope' in record) || record.dataScope === 'user')
  );
}

/** 注册期断言：返回不合格原因（合格时 `undefined`），供激活报错引用。 */
export function platformControlViolationOf(id: string, value: unknown): string | undefined {
  if (!isPlatformControlContribution(value)) {
    return '不是平台 control 契约形状（须经 @topos/plugin-node-api 的 controlContribution 构造，带 api: topos.platform-control.v1）';
  }
  if (!value.methods.includes(id)) {
    return `契约的 methods 未包含所注册的方法 ${id}`;
  }
  return undefined;
}
