/**
 * 按轮执行交给引擎的历史（`engine/engine-context.ts`）：首轮带上之前别人答的那几轮；续接时只补
 * 游标之后别人答的，不重复送引擎自己的问答；本轮问题只作 instruction。断言落在投递的消息与游标上。
 */
import { describe, expect, it } from 'vitest';

import type { SessionEvent } from '@topos/core';

import { engineContextPacket } from '@/engine/engine-context.js';
import type { ExternalTask } from '@/task-types.js';

const user = (text: string, inputId: string): SessionEvent => ({
  type: 'user.message',
  text,
  inputId,
  at: 1,
});
const reply = (text: string): SessionEvent => ({ type: 'assistant.message', text, at: 1 });

function recordsOf(events: readonly SessionEvent[]) {
  return events.map((value, index) => ({ seq: index + 1, value }));
}

function taskOf(overrides: Partial<ExternalTask> = {}): ExternalTask {
  return { current: { id: 'ins', inputId: 'q-now' }, ...overrides } as unknown as ExternalTask;
}

function messagesOf(prompt: string): readonly { author: string; text: string }[] {
  const json = prompt.slice(prompt.indexOf('{'));
  return (JSON.parse(json) as { messages: { author: string; text: string }[] }).messages;
}

describe('按轮执行交给引擎的历史', () => {
  it('首轮（新建原生会话）：带上本轮问题之前的整段对话，本轮问题只作指令，游标停在本轮问题', () => {
    const records = recordsOf([
      user('主模型那一问', 'q1'),
      reply('主模型的答复'),
      user('交给引擎', 'q-now'),
    ]);
    const packet = engineContextPacket(records, taskOf(), '交给引擎', 'fresh');
    expect(messagesOf(packet.prompt).map((one) => one.text)).toEqual([
      '主模型那一问',
      '主模型的答复',
    ]);
    expect(packet.mode).toBe('rebuild');
    expect(packet.throughSeq).toBe(3);
  });

  it('续接：只补游标之后别人答的那几轮，不重复送引擎自己上一轮的问答', () => {
    const records = recordsOf([
      user('主模型那一问', 'q1'),
      reply('主模型的答复'),
      user('引擎上一问', 'q2'),
      reply('引擎上一轮的答复'),
      user('中间换回主模型', 'q3'),
      reply('主模型中间的答复'),
      user('又交给引擎', 'q-now'),
    ]);
    const task = taskOf({
      providerSessionId: 'native-1',
      contextDelivery: {
        generation: 2,
        delivered: [],
        throughSeq: 3,
        providerSessionId: 'native-1',
      },
    });
    const packet = engineContextPacket(records, task, '又交给引擎', 'resumed');
    expect(messagesOf(packet.prompt).map((one) => one.text)).toEqual([
      '中间换回主模型',
      '主模型中间的答复',
    ]);
    expect(packet.mode).toBe('incremental');
    expect(packet.generation).toBe(2);
    expect(packet.throughSeq).toBe(7);
  });

  it('续接且中间没有别人答过：只送这一句', () => {
    const records = recordsOf([
      user('引擎上一问', 'q2'),
      reply('引擎上一轮的答复'),
      user('接着问引擎', 'q-now'),
    ]);
    const task = taskOf({
      providerSessionId: 'native-1',
      contextDelivery: {
        generation: 1,
        delivered: [],
        throughSeq: 1,
        providerSessionId: 'native-1',
      },
    });
    expect(engineContextPacket(records, task, '接着问引擎', 'resumed').prompt).toBe('接着问引擎');
  });

  it('游标属于别的原生会话（续接失败、人格变了）：按快照重建，不信旧游标', () => {
    const records = recordsOf([
      user('引擎上一问', 'q2'),
      reply('引擎上一轮的答复'),
      user('再问', 'q-now'),
    ]);
    const task = taskOf({
      providerSessionId: 'native-2',
      contextDelivery: {
        generation: 1,
        delivered: [],
        throughSeq: 1,
        providerSessionId: 'native-1',
      },
    });
    const packet = engineContextPacket(records, task, '再问', 'resumed');
    expect(packet.mode).toBe('rebuild');
    expect(messagesOf(packet.prompt)).toHaveLength(2);
  });

  it('会话召唤了人格：回复的作者写人格名', () => {
    const records = recordsOf([user('先问', 'q1'), reply('先答'), user('再问', 'q-now')]);
    const task = taskOf({ persona: { name: '示例人格', instructions: '示例正文' } });
    const authors = messagesOf(engineContextPacket(records, task, '再问', 'fresh').prompt).map(
      (one) => one.author,
    );
    expect(authors).toEqual(['用户', '示例人格']);
  });

  it('这一句带了上下文：正文原样放在投递包最前面，续接判定与游标不受影响', () => {
    const records = recordsOf([
      user('引擎上一问', 'q2'),
      reply('引擎上一轮的答复'),
      user('再问', 'q-now'),
    ]);
    const resumedTask = (context?: readonly { label: string; text: string }[]) =>
      taskOf({
        current: { id: 'ins', inputId: 'q-now', ...(context === undefined ? {} : { context }) },
        providerSessionId: 'native-1',
        contextDelivery: {
          generation: 3,
          delivered: [],
          throughSeq: 1,
          providerSessionId: 'native-1',
        },
      } as unknown as Partial<ExternalTask>);
    const plain = engineContextPacket(records, resumedTask(), '再问', 'resumed');
    const withContext = engineContextPacket(
      records,
      resumedTask([
        { label: '来源一', text: '片段一' },
        { label: '来源二', text: '片段二' },
      ]),
      '再问',
      'resumed',
    );
    expect(withContext.prompt).toBe(`片段一\n\n片段二\n\n${plain.prompt}`);
    expect(withContext.bytes).toBe(Buffer.byteLength(withContext.prompt, 'utf8'));
    expect(withContext.mode).toBe(plain.mode);
    expect(withContext.generation).toBe(plain.generation);
    expect(withContext.throughSeq).toBe(plain.throughSeq);
  });
});
