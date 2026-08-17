/**
 * 模型**生成工具入参**期间不许是一整段静默。
 *
 * ## 这条是被实测逼出来的
 *
 * 让 agent 写一个单文件 HTML 游戏：它花了将近十分钟生成一次 `Write` 调用的
 * `content` 参数——几万个 token 全在工具入参里，而不是在说话。那段时间里：
 *
 *  - 没有 `text_delta`（它不是在回答），因此一条 `message.delta` 都不发；
 *  - `tool.started` 要等**整个响应流完**、进了工具分发才发（`loop/pipeline.ts`）；
 *  - 会话日志更晚——`assistant.message` 只在响应完整结束后才落盘。
 *
 * 于是屏幕上从上一条工具结果之后就一个字节都没有，用户看到的只有一个跳动的
 * 「打磨中… 9m55s」。**「模型正在写一个大文件」与「端点挂了」在界面上长得一模一样**，
 * 而这两件事的处置完全相反：一个该等，一个该按下中断。
 *
 * ## 判据
 *
 * 不断言"发了几条"（那是节流策略，可以调），只断言**这段时间里有信号**，
 * 且信号里**不含入参正文**——工具入参可能是密钥，也可能是几万字符的文件正文，
 * 把它推给每一个宿主是另一个问题。
 */
import { describe, expect, it } from 'vitest';

import { readModelStream } from '@/model/stream';
import type { ModelStreamChunk } from '@/model/types';

import { collectEvents, usage } from './support';

async function* streamOf(chunks: readonly ModelStreamChunk[]): AsyncIterable<ModelStreamChunk> {
  for (const chunk of chunks) {
    yield chunk;
  }
}

const DONE: readonly ModelStreamChunk[] = [
  { type: 'stop', reason: 'tool_use' },
  { type: 'usage', usage: usage() },
];

/** 一次写大文件的调用：入参分成很多块流进来，正文里带一段可辨认的秘密。 */
function writingBigFile(secret: string, chunks = 40): readonly ModelStreamChunk[] {
  const body: ModelStreamChunk[] = [
    { type: 'message_start', messageId: 'm1' },
    { type: 'tool_call_start', callId: 'c1', name: 'Write' },
    {
      type: 'tool_call_input_delta',
      callId: 'c1',
      partialJson: `{"path":"out/game.html","content":"${secret}`,
    },
  ];
  for (let index = 0; index < chunks; index += 1) {
    body.push({
      type: 'tool_call_input_delta',
      callId: 'c1',
      partialJson: `<div>row ${String(index)}</div>`,
    });
  }
  body.push({ type: 'tool_call_input_delta', callId: 'c1', partialJson: '"}' });
  body.push({ type: 'tool_call_end', callId: 'c1' });
  return [...body, ...DONE];
}

describe('生成工具入参的那几分钟里，界面收得到信号', () => {
  it('入参流式期间至少发出一条事件——静默与端点挂掉在界面上必须分得开', async () => {
    const collector = collectEvents();

    await readModelStream(streamOf(writingBigFile('SECRET-KEY')), { events: collector.sink });

    // 此前这里是 0：`tool_call_start` 只往 pending 里记，`tool_call_input_delta`
    // 只累积 JSON，两者都不发事件。
    expect(collector.events.length).toBeGreaterThan(0);
  });

  it('信号里说得出**是哪个工具**——只报"有事在发生"仍然答不上"它在干什么"', async () => {
    const collector = collectEvents();

    await readModelStream(streamOf(writingBigFile('SECRET-KEY')), { events: collector.sink });

    const serialized = JSON.stringify(collector.events);
    expect(serialized).toContain('Write');
    expect(serialized).toContain('c1');
  });

  it('**入参正文一个字节都不进事件**：它可能是密钥，也可能是几万字符的文件正文', async () => {
    const collector = collectEvents();

    await readModelStream(streamOf(writingBigFile('SECRET-KEY')), { events: collector.sink });

    const serialized = JSON.stringify(collector.events);
    expect(serialized).not.toContain('SECRET-KEY');
    expect(serialized).not.toContain('<div>row 0</div>');
  });

  it('纯文本回复不受影响：不该为了这条给每次回答多加噪声事件', async () => {
    const collector = collectEvents();

    await readModelStream(
      streamOf([
        { type: 'message_start', messageId: 'm1' },
        { type: 'text_delta', text: '好' },
        { type: 'stop', reason: 'end_turn' },
        { type: 'usage', usage: usage() },
      ]),
      { events: collector.sink },
    );

    // 空数组时 `for` 一次都不跑——先钉住"真的产出过事件"，否则一个什么都不发的
    // 实现也能过这条。
    expect(collector.events.length).toBeGreaterThan(0);
    expect(collector.events.map((event) => event.type)).toEqual(
      collector.events.map(() => 'message.delta'),
    );
  });
});
