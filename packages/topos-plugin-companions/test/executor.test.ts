import { describe, expect, it } from 'vitest';
import { createCompanionControl } from '@/control.js';
import type { Message, Turn, Companion } from '@/types.js';
import { fixture } from '@/../test/fixture.js';

async function setup() {
  const f = fixture();
  const control = createCompanionControl();
  const call = (method: string, params: Record<string, unknown> = {}) =>
    control.handle(f.context, method, params);
  const a = (await call('companions.create', {
    requestId: 'a',
    name: '审阅',
    definitionId: 'role',
  })) as Companion;
  const b = (await call('companions.create', {
    requestId: 'b',
    name: '核对',
    definitionId: 'role',
  })) as Companion;
  const group = (await call('conversations.create', {
    requestId: 'g',
    kind: 'group',
    name: '讨论',
    participantIds: [a.id, b.id],
  })) as { id: string };
  const send = async () =>
    call('conversations.send', {
      requestId: 'm',
      conversationId: group.id,
      text: '核对内容',
    }) as Promise<{ message: Message; turn: Turn }>;
  const read = async () =>
    call('conversations.get', { id: group.id }) as Promise<{ messages: Message[]; turns: Turn[] }>;
  return { ...f, control, call, a, b, group, send, read };
}

describe('真实会话端口的有界执行', () => {
  it('依次运行两位，结果只回原群，终态后不自主续圈', async () => {
    const f = await setup();
    const sent = await f.send();
    expect(f.submit).toHaveBeenCalledTimes(1);
    const first = sent.turn.steps[0]!;
    f.outcomes.set(first.inputId, {
      seen: true,
      settled: true,
      status: 'ok',
      text: '核对结果',
      attachments: [],
    });
    await f.call('conversations.recover', { id: f.group.id });
    expect(f.submit).toHaveBeenCalledTimes(2);
    const second = sent.turn.steps[1]!;
    f.outcomes.set(second.inputId, {
      seen: true,
      settled: true,
      status: 'ok',
      text: '复核结果',
      attachments: [],
    });
    await f.call('conversations.recover', { id: f.group.id });
    const state = await f.read();
    expect(state.messages.map((one) => one.senderId)).toEqual(['local', f.a.id, f.b.id]);
    expect(state.turns[0]?.status).toBe('completed');
    await f.call('conversations.recover', { id: f.group.id });
    expect(f.submit).toHaveBeenCalledTimes(2);
  });

  it('丢失执行ACK不重复推理，按固定输入回执对账', async () => {
    const f = await setup();
    f.submit.mockRejectedValueOnce(new Error('连接中断'));
    const sent = await f.send();
    expect((await f.read()).turns[0]?.status).toBe('needs-attention');
    await f.call('conversations.recover', { id: f.group.id });
    expect(f.submit).toHaveBeenCalledTimes(1);
    const first = sent.turn.steps[0]!;
    f.outcomes.set(first.inputId, { seen: true, settled: false, text: '', attachments: [] });
    await f.call('conversations.recover', { id: f.group.id });
    expect((await f.read()).turns[0]?.status).toBe('running');
    expect(f.submit).toHaveBeenCalledTimes(1);
  });

  it('停止截断后续成员，迟到结果不作为新回复发布', async () => {
    const f = await setup();
    const sent = await f.send();
    await f.call('conversations.stop', { id: f.group.id });
    expect(f.cancel).toHaveBeenCalledWith(sent.turn.steps[0]?.sessionId);
    expect((await f.read()).turns[0]?.status).toBe('stopping');
    const first = sent.turn.steps[0]!;
    f.outcomes.set(first.inputId, {
      seen: true,
      settled: true,
      status: 'ok',
      text: '迟到结果',
      attachments: [],
    });
    await f.call('conversations.recover', { id: f.group.id });
    const state = await f.read();
    expect(state.turns[0]?.status).toBe('cancelled');
    expect(state.messages).toHaveLength(1);
    expect(f.submit).toHaveBeenCalledTimes(1);
  });

  it('失败只结算本轮，不启动排队伙伴，空答复不伪造内容', async () => {
    const f = await setup();
    const sent = await f.send();
    const first = sent.turn.steps[0]!;
    f.outcomes.set(first.inputId, {
      seen: true,
      settled: true,
      status: 'error',
      text: '外部原始错误',
      attachments: [],
    });
    await f.call('conversations.recover', { id: f.group.id });
    expect((await f.read()).turns[0]?.status).toBe('failed');
    expect((await f.read()).messages).toHaveLength(1);
    expect(f.submit).toHaveBeenCalledTimes(1);
  });

  it('暂停先封口，等待取消回执后才生效，恢复不新建主线', async () => {
    const f = await setup();
    const sent = await f.send();
    await f.call('companions.set-status', {
      id: f.a.id,
      requestId: 'pause',
      expectedRevision: 1,
      status: 'paused',
    });
    await expect(
      f.call('conversations.send', {
        requestId: 'new',
        conversationId: f.a.conversationId,
        text: '继续',
      }),
    ).rejects.toMatchObject({ code: 'COMPANION_INACTIVE' });
    expect(await f.call('companions.get', { id: f.a.id })).toMatchObject({ status: 'pausing' });
    f.outcomes.set(sent.turn.steps[0]!.inputId, {
      seen: true,
      settled: true,
      status: 'cancelled',
      text: '',
      attachments: [],
    });
    await f.call('companions.set-status', {
      id: f.a.id,
      requestId: 'pause',
      expectedRevision: 1,
      status: 'paused',
    });
    const paused = (await f.call('companions.get', { id: f.a.id })) as Companion;
    expect(paused.status).toBe('paused');
    await f.call('companions.set-status', {
      id: f.a.id,
      requestId: 'resume',
      expectedRevision: paused.revision,
      status: 'active',
    });
    expect(await f.call('companions.ensure-main', { id: f.a.id })).toMatchObject({
      sessionId: f.a.canonicalSessionId,
    });
  });
});

describe('执行前降级与停止失败', () => {
  it('共享记忆未隔离时不调用模型，记录明确准备失败', async () => {
    const f = await setup();
    f.context.capabilities!.isAvailable = async () => true;
    const sent = await f.send();
    expect(sent.turn.status).toBe('failed');
    expect(sent.turn.problem).toBe('RESOURCE_ISOLATION_UNAVAILABLE');
    expect(f.submit).not.toHaveBeenCalled();
  });
  it('停止失败不假装已取消，可以沿同一输入重试', async () => {
    const f = await setup();
    await f.send();
    f.cancel.mockImplementationOnce(() => {
      throw new Error('无法停止');
    });
    await expect(f.call('conversations.stop', { id: f.group.id })).rejects.toMatchObject({
      code: 'STOP_FAILED',
    });
    expect((await f.read()).turns[0]?.status).toBe('stopping');
    await f.call('conversations.stop', { id: f.group.id });
    expect(f.submit).toHaveBeenCalledTimes(1);
  });
});

describe('唯一产物保留', () => {
  it('附件是唯一输出时保留公开引用，不错误标为空产出', async () => {
    const f = await setup();
    const sent = (await f.call('conversations.send', {
      requestId: 'file',
      conversationId: f.a.conversationId,
      text: '生成结果',
    })) as { turn: Turn };
    const step = sent.turn.steps[0]!;
    f.outcomes.set(step.inputId, {
      seen: true,
      settled: true,
      status: 'ok',
      text: '',
      attachments: [{ locator: 'blob:result', mediaType: 'text/plain', name: '核对结果.txt' }],
    });
    await f.call('conversations.recover', { id: f.a.conversationId });
    const state = (await f.call('conversations.get', { id: f.a.conversationId })) as {
      messages: Message[];
      turns: Turn[];
    };
    expect(state.turns[0]?.status).toBe('completed');
    expect(state.messages.at(-1)?.attachments).toEqual([
      { locator: 'blob:result', mediaType: 'text/plain', name: '核对结果.txt' },
    ]);
  });
});
