/**
 * 行分帧。
 *
 * 这里测的东西在小消息下永远是对的，在模型吐出一段长文本的那一刻才出问题——
 * 也就是说，它只有在**故意构造块边界**的测试里才暴露得出来。
 */
import { PassThrough } from 'node:stream';

import { describe, expect, it } from 'vitest';
import { createServerJournal, encodeFrame } from '@topos/core/protocol';
import type { ClientFrame } from '@topos/core/protocol';

import { createLineSplitter } from '@/transport/line-stream.js';
import { createStdioServerTransport } from '@/transport/stdio.js';

describe('行分帧', () => {
  it('半行留在缓冲里，等到下一块补齐才吐出', () => {
    const splitter = createLineSplitter();
    expect(splitter.push('{"a":')).toEqual([]);
    expect(splitter.push('1}\n')).toEqual(['{"a":1}']);
  });

  it('一块里含多行时全部吐出，顺序不变', () => {
    const splitter = createLineSplitter();
    expect(splitter.push('a\nb\nc\n')).toEqual(['a', 'b', 'c']);
  });

  it('剥掉行尾的 \\r（Windows 管道会带它）', () => {
    const splitter = createLineSplitter();
    expect(splitter.push('a\r\nb\r\n')).toEqual(['a', 'b']);
  });

  it('空行被跳过，而不是当成一次解码失败', () => {
    const splitter = createLineSplitter();
    expect(splitter.push('a\n\n   \nb\n')).toEqual(['a', 'b']);
  });

  it('flush 把最后一段没有换行结尾的内容吐出来', () => {
    const splitter = createLineSplitter();
    expect(splitter.push('tail')).toEqual([]);
    expect(splitter.flush()).toEqual(['tail']);
    // flush 之后缓冲已空，再 flush 不该重复吐。
    expect(splitter.flush()).toEqual([]);
  });

  it('长半行跨多个块后仍保留后续整行及末尾半行', () => {
    const splitter = createLineSplitter();
    const fragment = '正文'.repeat(1024);
    for (let index = 0; index < 100; index += 1) {
      expect(splitter.push(fragment)).toEqual([]);
    }
    expect(splitter.push('\r\nnext\nlast')).toEqual([fragment.repeat(100), 'next']);
    expect(splitter.flush()).toEqual(['last']);
  });

  it('空块不改变半行，超限回调计数保持已有字符长度口径', () => {
    const dropped: number[] = [];
    const splitter = createLineSplitter({ maxLineBytes: 3, onOverflow: (n) => dropped.push(n) });
    splitter.push('正文');
    splitter.push('');
    splitter.push('过长');
    expect(dropped).toEqual([4]);
    expect(splitter.push('新\n')).toEqual(['新']);
  });

  it('单行超限时丢弃缓冲并通知，而不是静默截断出一个内容错误的帧', () => {
    const dropped: number[] = [];
    const splitter = createLineSplitter({ maxLineBytes: 8, onOverflow: (n) => dropped.push(n) });
    expect(splitter.push('0123456789')).toEqual([]);
    expect(dropped).toEqual([10]);
    // 缓冲已清空：后续的完整行照常解析，不被前面那截污染。
    expect(splitter.push('ok\n')).toEqual(['ok']);
  });
});

describe('stdio 服务端在任意块边界上都能还原出帧', () => {
  it('把一串帧逐字节喂进去，收到的帧数与内容都不变', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const server = createStdioServerTransport({ input, output });
    const received: ClientFrame[] = [];
    server.onClientFrame((frame) => received.push(frame));

    const factory = createServerJournal({ runId: 'r1', now: () => 1 });
    // 借 journal 造两个合法的**服务端**帧，再手工改成客户端方向的 reply。
    const seqs = [
      factory.event({ type: 'run.started', runId: 'r1' }).seq,
      factory.event({ type: 'run.started', runId: 'r1' }).seq,
    ];
    const wire = seqs
      .map((seq) =>
        encodeFrame({
          v: 2,
          runId: 'r1',
          seq,
          ts: 1,
          kind: 'reply',
          id: `req-${seq}`,
          payload: { type: 'input', outcome: 'answered', value: '好' },
        }),
      )
      .join('\n');

    for (const char of `${wire}\n`) {
      input.write(char);
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });

    expect(received.map((frame) => (frame.kind === 'reply' ? frame.id : ''))).toEqual([
      'req-1',
      'req-2',
    ]);
  });

  it('对端合上标准输出即视为链路关闭，缓冲里剩下的整行仍然交付', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const server = createStdioServerTransport({ input, output });
    const received: ClientFrame[] = [];
    const closes: string[] = [];
    server.onClientFrame((frame) => received.push(frame));
    server.onClose((reason) => closes.push(reason.origin));

    // 最后一帧刻意不带换行：进程被杀时管道就是这样断的。
    input.write(
      encodeFrame({ v: 2, runId: 'r1', seq: 1, ts: 1, kind: 'interrupt', reason: '收摊' }),
    );
    input.end();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });

    expect(received.map((frame) => frame.kind)).toEqual(['interrupt']);
    expect(closes).toEqual(['remote']);
  });

  it('写出的每一行都以换行结尾，且一行一帧', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    output.setEncoding('utf8');
    const server = createStdioServerTransport({ input, output });
    const journal = createServerJournal({ runId: 'r1', now: () => 1 });

    server.send(journal.event({ type: 'run.started', runId: 'r1' }));
    server.send(journal.event({ type: 'notice', level: 'info', message: '含\n换行的正文' }));
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });

    const text = output.read() as string;
    // 正文里的换行被 JSON 转义成 \n 两个字符，因此整体仍然是两行。
    expect(text.split('\n').filter((line) => line !== '')).toHaveLength(2);
    expect(text.endsWith('\n')).toBe(true);
  });
});
