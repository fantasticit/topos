/** 不调用用户对象的 getter / toJSON；只接受大小受限的纯 JSON 数据。 */
export function cloneBoundedJson(input: unknown): unknown {
  let budget = 65_536;
  const ancestors = new Set<object>();
  const visit = (value: unknown, depth: number): unknown => {
    budget -= 1;
    if (budget < 0 || depth > 32) {
      throw new Error('JSON 超出限制');
    }
    if (value === null || typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string') {
      budget -= value.length;
      if (budget < 0) {
        throw new Error('JSON 超出限制');
      }
      return value;
    }
    if (typeof value !== 'object' || value === null || ancestors.has(value)) {
      throw new Error('数据不是纯 JSON');
    }
    const prototype: unknown = Object.getPrototypeOf(value);
    const allowed = Array.isArray(value) || prototype === Object.prototype || prototype === null;
    if (!allowed || Object.getOwnPropertySymbols(value).length > 0) {
      throw new Error('数据不是纯 JSON');
    }
    ancestors.add(value);
    const result: unknown = Array.isArray(value)
      ? cloneArray(value, depth, visit)
      : cloneRecord(value, depth, visit);
    ancestors.delete(value);
    return result;
  };
  const result = visit(input, 0);
  if (JSON.stringify(result).length > 65_536) {
    throw new Error('JSON 超出限制');
  }
  return result;
}

function cloneArray(
  value: unknown[],
  depth: number,
  visit: (value: unknown, depth: number) => unknown,
): unknown[] {
  if (value.length > 200) {
    throw new Error('数组超出限制');
  }
  if (Object.getOwnPropertyNames(value).length !== value.length + 1) {
    throw new Error('数组包含非 JSON 属性');
  }
  return Array.from({ length: value.length }, (_, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) {
      throw new Error('数据不是纯 JSON');
    }
    return visit(descriptor.value, depth + 1);
  });
}

function cloneRecord(
  value: object,
  depth: number,
  visit: (value: unknown, depth: number) => unknown,
): Record<string, unknown> {
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(value)) {
    if (key.length > 256) {
      throw new Error('字段名超出限制');
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!Object.hasOwn(descriptor, 'value')) {
      throw new Error('数据不是纯 JSON');
    }
    result[key] = visit(descriptor.value, depth + 1);
  }
  return result;
}
