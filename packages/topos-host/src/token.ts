import { randomBytes } from 'node:crypto';

/** 一次性进程内凭证：不落盘。 */
export function mintToken(): string {
  return randomBytes(32).toString('hex');
}

export function tokensEqual(expected: string, received: string | undefined): boolean {
  if (received === undefined || received.length !== expected.length) {
    return false;
  }
  let mismatch = 0;
  for (let i = 0; i < expected.length; i += 1) {
    mismatch |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  }
  return mismatch === 0;
}
