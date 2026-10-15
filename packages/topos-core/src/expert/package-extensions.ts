import { ExpertError } from './types.js';

/**
 * 专家包只保存插件命名空间数据，不解释任何插件字段。
 *
 * 清单来自 JSON，因此这里唯一需要守住的是顶层形状与不可变性；各插件必须在自己的
 * 包内校验所拥有命名空间。这样新增服务需求、展示字段或执行参数时不再修改 core。
 */
export function expertPackageExtensionsOf(
  value: unknown,
  source: string,
): Readonly<Record<string, unknown>> {
  if (value === undefined) {
    return Object.freeze({});
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ExpertError(
      'expert-invalid',
      `专家包 ${source} 的 extensions 必须是按插件命名空间组织的对象。`,
    );
  }
  return deepFreeze(value as Record<string, unknown>);
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) {
    return value;
  }
  for (const nested of Object.values(value)) {
    deepFreeze(nested);
  }
  return Object.freeze(value);
}
