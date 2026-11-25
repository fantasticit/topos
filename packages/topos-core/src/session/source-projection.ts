import { modelVisibleProjectorOf, projectionKeyOf, type Projection } from './model-visible.js';
import { inspectProjectionMaterialization } from './projection-materialization.js';
import type { DeriveOptions } from './derive.js';
import type { SessionEvent } from './types.js';

export function matchesAudience(
  projection: Projection | { readonly audience?: Readonly<Record<string, string>> },
  options: DeriveOptions,
): boolean {
  if (!('audience' in projection) || projection.audience === undefined) {
    return true;
  }
  if (options.audience === undefined) {
    /*
     * 带受众的槽或替换是一份受限投影，不是“没传筛选器就选最新”的全局状态。
     * 通用重放与其他无受众消费者若默认放行，会把并发运行的私有快照或摘要
     * 暴露给其他运行。因此受限投影一律默认拒绝，只对显式匹配的受众开放。
     */
    return false;
  }
  return Object.entries(projection.audience).every(
    ([key, value]) => options.audience?.[key] === value,
  );
}

export function projectionFor(
  event: SessionEvent,
  persistent: ReturnType<
    typeof inspectProjectionMaterialization
  >['modelByTarget'] extends ReadonlyMap<number, infer Decision>
    ? Decision | undefined
    : never,
): Projection | undefined {
  if (persistent?.kind === 'operation') {
    return persistent.operation as Projection;
  }
  if (persistent?.kind === 'none') {
    return undefined;
  }
  return modelVisibleProjectorOf(projectionKeyOf(event))?.(event);
}

/** 旧替换事件序号是代次屏障，不等同于被替换前缀水位。 */
export function legacyViewBarrierOf(
  records: readonly import('../store/types.js').StoredRecord<SessionEvent>[],
  options: DeriveOptions = {},
): number {
  const materialized = inspectProjectionMaterialization(records);
  return records.reduce((last, record) => {
    const projection = projectionFor(record.value, materialized.modelByTarget.get(record.seq));
    return projection?.kind === 'replace' && matchesAudience(projection, options)
      ? record.seq
      : last;
  }, 0);
}
