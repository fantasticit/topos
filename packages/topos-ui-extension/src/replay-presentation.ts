import type { ReplayBodySpec } from './presentation-types.js';
/** 只遍历自有属性，不执行查询表达式或访问原型。 */
function read(input: unknown, path: string): unknown {
  let current = input;
  for (const key of path.split('.')) {
    if (typeof current !== 'object' || current === null || !Object.hasOwn(current, key)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}
/** 回放正文不截断；摘要上限与滚动布局由消费者负责。 */
export function replayBodyText(spec: ReplayBodySpec, input: unknown): string | undefined {
  const value = read(input, spec.path);
  if (spec.itemPath === undefined) {
    return typeof value === 'string' && value !== '' ? value : undefined;
  }
  if (!Array.isArray(value)) {
    return undefined;
  }
  const path = spec.itemPath;
  const text = value
    .flatMap((item) => {
      const part = read(item, path);
      return typeof part === 'string' && part.trim() !== '' ? [part.trim()] : [];
    })
    .join('\n\n');
  return text || undefined;
}
