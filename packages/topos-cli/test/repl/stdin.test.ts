/**
 * 按行取输入。
 *
 * 边界全在这儿：最后一行没有换行符、流中途结束、空行与"结束"的区别。
 * 最后一条最要紧——把 EOF 折成空串，一场对话会在用户按下回车时莫名其妙地收场。
 */
import { PassThrough, Readable } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { createLineReader } from '@/repl/stdin.js';

describe('按行读输入', () => {
  it('一行一行地给，给完报"没有了"', async () => {
    const reader = createLineReader({ input: Readable.from(['第一行\n第二行\n']) });

    expect(await reader.readLine()).toBe('第一行');
    expect(await reader.readLine()).toBe('第二行');
    expect(await reader.readLine()).toBeUndefined();
    reader.close();
  });

  it('最后一行没有换行符也算一行——它是用户打完就走的那一行', async () => {
    const reader = createLineReader({ input: Readable.from(['只有一行，没有换行符']) });

    expect(await reader.readLine()).toBe('只有一行，没有换行符');
    expect(await reader.readLine()).toBeUndefined();
    reader.close();
  });

  it('空行是空行，不是输入结束', async () => {
    const reader = createLineReader({ input: Readable.from(['\n收工\n']) });

    expect(await reader.readLine()).toBe('');
    expect(await reader.readLine()).toBe('收工');
    reader.close();
  });

  it('给了输出流就打提示符，没给就不打', async () => {
    const output = new PassThrough();
    const written: string[] = [];
    output.on('data', (chunk: Buffer) => written.push(chunk.toString('utf8')));
    const reader = createLineReader({
      input: Readable.from(['一\n']),
      output,
      prompt: '> ',
    });

    await reader.readLine();
    reader.close();

    expect(written.join('')).toContain('> ');
  });

  it('关两次不出事——清理路径上没人保证只调一次', async () => {
    const reader = createLineReader({ input: Readable.from(['一\n']) });

    await reader.readLine();
    reader.close();

    expect(() => reader.close()).not.toThrow();
  });
});
