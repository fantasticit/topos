import type { MemoryScope } from './types.js';

export interface MemoryIdentity {
  readonly id: string;
  readonly scope: MemoryScope;
}

/** 标识只在作用域内唯一；内部索引一律使用完整身份，不能只拿 `id` 当键。 */
export function memoryIdentityOf(record: MemoryIdentity): string {
  return `${record.scope}\u0000${record.id}`;
}
