export class ConnectorAuthenticationError extends Error {
  constructor() {
    super('连接授权已失效，请重新授权。');
  }
}
import type { DeliveryState } from './types.js';

export class DeliveryError extends Error {
  constructor(readonly kind: 'uncertain' | 'retryable' | 'failed' | 'waiting-user') {
    super(kind);
  }
}

export function deliveryAfterError(error: { kind: string }, attempts: number): DeliveryState {
  if (error.kind === 'retryable') {
    return attempts < 5 ? 'pending' : 'failed';
  }
  if (error.kind === 'waiting-user' || error.kind === 'failed') {
    return error.kind;
  }
  return 'uncertain';
}

export function splitText(text: string, limit: number): string[] {
  if (limit < 4) {
    throw new Error('文本分片上限不能小于四字节。');
  }
  const parts: string[] = [];
  let part = '';
  let bytes = 0;
  for (const character of text) {
    const size = new TextEncoder().encode(character).length;
    if (bytes + size > limit) {
      parts.push(part);
      part = '';
      bytes = 0;
    }
    part += character;
    bytes += size;
  }
  if (part !== '') {
    parts.push(part);
  }
  return parts;
}
