import { expect, it } from 'vitest';
import { splitText, deliveryAfterError } from '@/outbox.js';

it('按 UTF-8 字节分片且保留所有字符，未知发送结果不自动重试', () => {
  const parts = splitText('你好世界abc', 7);
  expect(parts.join('')).toBe('你好世界abc');
  expect(parts.every((part) => new TextEncoder().encode(part).length <= 7)).toBe(true);
  expect(deliveryAfterError({ kind: 'uncertain' }, 1)).toBe('uncertain');
  expect(deliveryAfterError({ kind: 'retryable' }, 5)).toBe('failed');
  expect(deliveryAfterError({ kind: 'retryable' }, 1)).toBe('pending');
});
