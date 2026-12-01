import { describe, expect, it, vi } from 'vitest';
import { createCompanionControl } from '@/control.js';
import { fixture } from '@/../test/fixture.js';

interface RpcResult {
  id: string;
  conversationId: string;
  canonicalSessionId: string;
  message: { id: string; sequence: number };
  messages: unknown[];
  reactions: unknown[];
}

async function setup() {
  const f = fixture();
  const control = createCompanionControl();
  const call = (method: string, params: Record<string, unknown> = {}) =>
    control.handle(f.context, method, params) as Promise<RpcResult>;
  const create = (requestId: string) =>
    call('companions.create', {
      requestId,
      name: requestId,
      definitionId: 'role',
    });
  return { ...f, call, create, control };
}

describe('伙伴公开控制入口', () => {
  it('同定义实例独立，重复请求与重开保持唯一主线', async () => {
    const f = await setup();
    const a = await f.create('first');
    const repeated = await f.create('first');
    const b = await f.create('second');
    expect(repeated.id).toBe(a.id);
    expect(b.id).not.toBe(a.id);
    expect(b.canonicalSessionId).not.toBe(a.canonicalSessionId);
    const reopened = createCompanionControl();
    expect(await reopened.handle(f.context, 'companions.ensure-main', { id: a.id })).toMatchObject({
      sessionId: a.canonicalSessionId,
    });
    expect(f.selectSummon).toHaveBeenCalledWith('w1', a.canonicalSessionId, {
      provider: '@topos/plugin-companions',
      id: a.id,
    });
  });

  it('拒绝变更幂等请求负载与跨用户或工作区读取', async () => {
    const f = await setup();
    const a = await f.create('first');
    await expect(
      f.call('companions.create', { requestId: 'first', name: '改变', definitionId: 'role' }),
    ).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
    const foreign = { ...f.context, userId: 'other' };
    await expect(f.control.handle(foreign, 'companions.get', { id: a.id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      f.control.handle({ ...f.context, workspaceId: 'w2' }, 'companions.get', { id: a.id }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('主线、群聊、私聊、话题隔离，重复线程只有一个对象', async () => {
    const f = await setup();
    const a = await f.create('a');
    const b = await f.create('b');
    const group = await f.call('conversations.create', {
      requestId: 'group',
      kind: 'group',
      name: '讨论',
      participantIds: [a.id, b.id],
    });
    const dm = await f.call('conversations.create', {
      requestId: 'dm',
      kind: 'direct',
      participantIds: [b.id, a.id],
    });
    const same = await f.call('conversations.create', {
      requestId: 'dm2',
      kind: 'direct',
      participantIds: [a.id, b.id],
    });
    expect(same.id).toBe(dm.id);
    const message = await f.call('conversations.send', {
      requestId: 'message',
      conversationId: group.id,
      text: '核对',
      responders: [],
    });
    const thread = await f.call('conversations.ensure-thread', {
      requestId: 'thread',
      conversationId: group.id,
      rootMessageId: message.message.id,
    });
    const again = await f.call('conversations.ensure-thread', {
      requestId: 'thread2',
      conversationId: group.id,
      rootMessageId: message.message.id,
    });
    expect(again.id).toBe(thread.id);
    expect(new Set([a.conversationId, group.id, dm.id, thread.id]).size).toBe(4);
    expect((await f.call('conversations.get', { id: dm.id })).messages).toHaveLength(0);
  });

  it('接受消息幂等，序号单调，引用不能越过对话边界', async () => {
    const f = await setup();
    const a = await f.create('a');
    const b = await f.create('b');
    const first = await f.call('conversations.send', {
      requestId: 'm1',
      conversationId: a.conversationId,
      text: '一',
      responders: [],
    });
    const repeat = await f.call('conversations.send', {
      requestId: 'm1',
      conversationId: a.conversationId,
      text: '一',
      responders: [],
    });
    expect(repeat.message.id).toBe(first.message.id);
    const second = await f.call('conversations.send', {
      requestId: 'm2',
      conversationId: a.conversationId,
      text: '二',
      responders: [],
    });
    expect(second.message.sequence).toBeGreaterThan(first.message.sequence);
    await expect(
      f.call('conversations.send', {
        requestId: 'm3',
        conversationId: b.conversationId,
        text: '三',
        quoteId: first.message.id,
        responders: [],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_QUOTE' });
  });

  it('后台阅读不推进读位，表情幂等且不执行模型', async () => {
    const f = await setup();
    const a = await f.create('a');
    const m = await f.call('conversations.send', {
      requestId: 'm',
      conversationId: a.conversationId,
      text: '一',
      responders: [],
    });
    expect(
      await f.call('conversations.read', {
        id: a.conversationId,
        sequence: 1,
        visible: false,
        atEnd: true,
      }),
    ).toMatchObject({ sequence: 0 });
    expect(
      await f.call('conversations.read', {
        id: a.conversationId,
        sequence: 1,
        visible: true,
        atEnd: true,
      }),
    ).toMatchObject({ sequence: 1 });
    for (let i = 0; i < 2; i++) {
      await f.call('conversations.react', {
        id: a.conversationId,
        messageId: m.message.id,
        reaction: '同意',
        active: true,
      });
    }
    expect((await f.call('conversations.get', { id: a.conversationId })).reactions).toHaveLength(1);
    expect(f.submit).not.toHaveBeenCalled();
  });

  it('可选资源与远程缺席明确降级，既有快照不依赖可变定义', async () => {
    const f = await setup();
    const a = await f.create('a');
    expect(await f.call('companions.resources', { id: a.id })).toMatchObject({
      memory: { available: false },
      automations: { available: false },
      skills: { available: false },
    });
    expect(await f.call('companions.connection')).toEqual({
      mode: 'local-only',
      remoteAvailable: false,
      syncAvailable: false,
      reason: 'service-not-connected',
    });
    await expect(f.call('companions.transfer', { id: a.id })).rejects.toMatchObject({
      code: 'CAPABILITY_UNAVAILABLE',
    });
  });
});

describe('关注与混合收件投影', () => {
  it('关注优先，无消息不造时间，用户自己的消息不算未读', async () => {
    const f = await setup();
    const a = await f.create('a');
    const b = await f.create('b');
    await f.call('companions.follow', {
      id: a.id,
      requestId: 'follow',
      expectedRevision: 1,
      followed: true,
    });
    await f.call('conversations.send', {
      requestId: 'own',
      conversationId: b.conversationId,
      text: '核对',
      responders: [],
    });
    const rows = (await f.control.handle(f.context, 'companions.roster', {})) as {
      id: string;
      unread: number;
      updatedAt: number | null;
    }[];
    expect(rows[0]?.id).toBe(a.id);
    expect(rows[0]?.updatedAt).toBeNull();
    expect(rows.find((one) => one.id === b.id)?.unread).toBe(0);
  });
});

describe('持久化边界', () => {
  it('删除幂等保留可读对话，实例不会被迟到创建复活', async () => {
    const f = await setup();
    const one = await f.create('a');
    const params = { id: one.id, requestId: 'delete', expectedRevision: 1, status: 'deleted' };
    await f.call('companions.set-status', params);
    await expect(f.call('companions.set-status', params)).resolves.toMatchObject({
      status: 'deleted',
    });
    await expect(f.create('a')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await f.call('conversations.get', { id: one.conversationId })).messages).toHaveLength(
      0,
    );
  });
  it('失效作用域拒绝持久写入，不污染新会话', async () => {
    const f = await setup();
    const controller = new AbortController();
    controller.abort();
    await expect(
      f.control.handle({ ...f.context, signal: controller.signal }, 'companions.create', {
        requestId: 'closed',
        name: '核对',
        definitionId: 'role',
      }),
    ).rejects.toBeDefined();
    expect(f.values.size).toBe(0);
  });
});

describe('主线准备失败后的对账', () => {
  it('未准备完成不发布为正常伙伴，同请求恢复同一身份且不重建会话', async () => {
    const f = await setup();
    f.selectSummon.mockRejectedValueOnce(new Error('选择失败'));
    await expect(f.create('recover')).rejects.toBeDefined();
    const state = (await f.control.handle(f.context, 'companions.list', {})) as {
      id: string;
      status: string;
      canonicalSessionId: string;
    }[];
    expect(state[0]?.status).toBe('needs-attention');
    const recovered = await f.create('recover');
    expect(recovered.id).toBe(state[0]?.id);
    expect(recovered.canonicalSessionId).toBe(state[0]?.canonicalSessionId);
    expect(recovered).toMatchObject({ status: 'active' });
    expect(f.sessions.has(recovered.canonicalSessionId)).toBe(true);
  });
});

describe('并发主线准备', () => {
  it('同请求的交错准备只向真实宿主创建一次会话', async () => {
    const f = await setup();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const original = f.context.agent!.createSession;
    const create = vi
      .spyOn(f.context.agent!, 'createSession')
      .mockImplementation(async (id, workspace) => {
        entered();
        await gate;
        return original(id, workspace);
      });
    const results = Promise.all([f.create('same'), f.create('same')]);
    await ready;
    release();
    const [first, second] = await results;
    expect(first.id).toBe(second.id);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
