/**
 * 请求装配里的图像：带图的工具结果怎么变成 OpenAI 兼容端点认得的形状。
 *
 * 端点的 `tool` 消息只收文本，图像只能放进 `user` 消息的 `image_url` 分片里；而且
 * 同一批工具结果必须**连续**排在发起调用的那条助手消息之后——中间插进一条 `user`
 * 消息，端点会整体拒绝请求。所以图像要等这一批 `tool` 消息排完再统一跟上。
 *
 * 字节由调用方按定位符预先取好（`inlineMedia`）；取不到的定位符照旧丢弃，不许把
 * 请求整体弄坏。
 */
import { describe, expect, it } from 'vitest';

import { buildChatRequest } from '@/model/openai/request';
import type { TransportRequest } from '@/model/types';
import type { SessionEvent } from '@/session/types';

import { messagesOf } from '../support';

type WireMessage = { role: string; content?: unknown; tool_call_id?: string };

const PNG_B64 = 'iVBORw0KGgo=';

function readCall(callIds: readonly string[]): SessionEvent {
  return {
    type: 'assistant.message',
    toolCalls: callIds.map((callId) => ({
      callId,
      name: 'Read',
      input: { path: `${callId}.png` },
    })),
  };
}

function imageResult(callId: string, locator: string, modelVisible = true): SessionEvent {
  return {
    type: 'tool.result',
    callId,
    name: 'Read',
    output: `${callId} 已读取`,
    attachments: [{ locator, mediaType: 'image/png', ...(modelVisible ? { modelVisible } : {}) }],
  };
}

function wire(
  events: readonly SessionEvent[],
  inlineMedia?: TransportRequest['inlineMedia'],
): readonly WireMessage[] {
  const request: TransportRequest = {
    model: 'm',
    messages: messagesOf(events),
    stream: false,
    ...(inlineMedia === undefined ? {} : { inlineMedia }),
  };
  return buildChatRequest(request).messages as readonly WireMessage[];
}

describe('请求装配：工具结果里的图像', () => {
  it('图像跟在 tool 消息之后，放进一条 user 消息的 image_url 分片', () => {
    const messages = wire(
      [{ type: 'user.message', text: '看图' }, readCall(['c1']), imageResult('c1', 'blob-1')],
      { 'blob-1': { mediaType: 'image/png', base64: PNG_B64 } },
    );

    expect(messages.map((one) => one.role)).toEqual(['user', 'assistant', 'tool', 'user']);
    expect(messages[2]).toEqual({ role: 'tool', tool_call_id: 'c1', content: 'c1 已读取' });
    expect(messages[3]?.content).toEqual([
      { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG_B64}` } },
    ]);
  });

  it('同一批多个结果时，图像等全部 tool 消息排完再统一跟上，保持顺序', () => {
    const messages = wire(
      [
        { type: 'user.message', text: '看两张' },
        readCall(['c1', 'c2']),
        imageResult('c1', 'blob-1'),
        imageResult('c2', 'blob-2'),
        { type: 'user.message', text: '继续' },
      ],
      {
        'blob-1': { mediaType: 'image/png', base64: 'AAAA' },
        'blob-2': { mediaType: 'image/png', base64: 'BBBB' },
      },
    );

    expect(messages.map((one) => one.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'tool',
      'user',
      'user',
    ]);
    const urls = (messages[4]?.content as { image_url: { url: string } }[]).map(
      (part) => part.image_url.url,
    );
    expect(urls).toEqual(['data:image/png;base64,AAAA', 'data:image/png;base64,BBBB']);
  });

  it('没有取到字节的定位符照旧丢弃，请求形状与纯文本一致', () => {
    const events: SessionEvent[] = [
      { type: 'user.message', text: '看图' },
      readCall(['c1']),
      imageResult('c1', 'blob-1'),
    ];

    expect(wire(events, {})).toEqual(wire(events));
    expect(wire(events).map((one) => one.role)).toEqual(['user', 'assistant', 'tool']);
  });

  it('未标记 modelVisible 的附件不进模型历史，给了字节也不发', () => {
    const messages = wire(
      [
        { type: 'user.message', text: '看图' },
        readCall(['c1']),
        imageResult('c1', 'blob-1', false),
      ],
      { 'blob-1': { mediaType: 'image/png', base64: PNG_B64 } },
    );

    expect(messages.map((one) => one.role)).toEqual(['user', 'assistant', 'tool']);
  });

  it('用户消息带的图与正文合进同一条 user 消息', () => {
    const messages = wire(
      [
        {
          type: 'user.message',
          text: '这张图里是什么',
          attachments: [{ locator: 'blob-u', mediaType: 'image/jpeg' }],
        },
      ],
      { 'blob-u': { mediaType: 'image/jpeg', base64: 'JJJJ' } },
    );

    expect(messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: '这张图里是什么' },
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,JJJJ' } },
        ],
      },
    ]);
  });
});
