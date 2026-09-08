import { createHash } from 'node:crypto';

export function identityOf(...parts: string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
