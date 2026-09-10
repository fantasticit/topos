import { describe, expect, it } from 'vitest';
import { JsonLines } from '@/json-lines.js';

describe('外部协议流', () => {
  it('跨字节分片保留中文并接收最后一个没有换行的事件', () => {
    const events: unknown[] = [];
    const parser = new JsonLines((event) => events.push(event));
    const bytes = new TextEncoder().encode('{"text":"执行"}\n{"done":true}');
    for (const byte of bytes) {
      parser.push(Uint8Array.of(byte));
    }
    parser.end();
    expect(events).toEqual([{ text: '执行' }, { done: true }]);
  });
});
