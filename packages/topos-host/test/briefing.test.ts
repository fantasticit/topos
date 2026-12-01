import { expect, it, vi } from 'vitest';
import { openSessionLog } from '@topos/core';
import { briefingSnapshot, generateBriefing, cancelBriefing } from '@/briefing.js';
import { withLocalHost } from '@/../test/local-host-fixture.js';

it('简报隔离工作区，只将有成功输出的终态列为交付，停止与空闲不伪造交付', async () => {
  await withLocalHost(async (host) => {
    await host.createWorkspace('w1', '甲');
    await host.createWorkspace('w2', '乙');
    for (const id of ['ok', 'stopped', 'empty', 'idle', 'error']) {
      await host.createSession(id, 'w1');
      const log = openSessionLog({ store: (await host.workspaceOf('w1')).events, sessionId: id });
      if (id === 'idle') {
        continue;
      }
      if (id !== 'empty') {
        await log.append([{ type: 'assistant.message', text: '可定位结果', at: Date.now() }]);
      }
      await log.append([
        {
          type: 'run.settled',
          runId: id,
          status:
            ({ stopped: 'interrupted', error: 'error' } as const)[id as 'stopped' | 'error'] ??
            'ok',
          at: Date.now(),
          steps: 1,
          usage: {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            turns: 1,
            wallMs: 1,
          },
        },
      ]);
    }
    await host.createSession('foreign', 'w2');
    host.sessions.require('foreign').phase = 'running';
    const facts = await briefingSnapshot(host, 'w1');
    expect(facts.items.map((one) => [one.sessionId, one.kind]).sort()).toEqual([
      ['error', 'failed'],
      ['ok', 'delivered'],
    ]);
    expect(facts.items.every((one) => one.workspaceId === 'w1' && one.seq > 0)).toBe(true);
    expect((await briefingSnapshot(host, 'w1')).revision).toBe(facts.revision);
  });
});

it('主模型缺席零调用，伪造来源拒收；请求、输出和用量均有本地记录', async () => {
  await withLocalHost(async (host) => {
    await host.createWorkspace('w1', '甲');
    await host.createSession('s1', 'w1');
    host.sessions.require('s1').phase = 'running';
    const complete = vi.fn();
    Object.defineProperty(host, 'transport', { value: { complete }, configurable: true });
    await expect(generateBriefing(host, 'w1')).rejects.toBeDefined();
    expect(complete).not.toHaveBeenCalled();
    await host.upsertModel(
      {
        id: 'main',
        displayName: '主模型',
        baseUrl: 'http://127.0.0.1:8080',
        model: 'main',
        fillUsage: [],
      },
      'private-key',
    );
    await host.selectModel('main');
    vi.spyOn(host, 'requireModel');
    complete.mockResolvedValue({
      text: JSON.stringify({ items: [{ ref: 'foreign', text: '伪造' }] }),
    });
    await expect(generateBriefing(host, 'w1')).rejects.toMatchObject({ code: 'BRIEFING_INVALID' });
    const facts = await briefingSnapshot(host, 'w1');
    complete.mockResolvedValue({
      text: JSON.stringify({ items: [{ ref: facts.items[0]!.ref, text: '任务正在执行' }] }),
      usage: { inputTokens: 8, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });
    const result = await generateBriefing(host, 'w1');
    expect(result.items[0]?.ref).toBe(facts.items[0]?.ref);
    expect(result.usage).toMatchObject({ inputTokens: 8 });
    expect(host.requireModel).toHaveBeenCalledWith();
    const log = openSessionLog({
      store: host.process.storage.createEventStore(
        host.process.layout.user(host.userId).dataDir('briefing-calls'),
      ),
      sessionId: result.requestId,
    });
    const records = await log.records();
    expect(records.map((r) => r.value.type)).toEqual(['user.message', 'assistant.message']);
    expect(complete.mock.calls.at(-1)?.[0].tools).toBeUndefined();
    expect((await briefingSnapshot(host, 'w1')).items).toEqual(facts.items);
  });
});

it.each(['model', 'source', 'cancel'])(
  '生成期间 %s 变化拒绝旧结果，不写入有效简报',
  async (change) => {
    await withLocalHost(async (host) => {
      await host.createWorkspace('w1', '甲');
      await host.createSession('s1', 'w1');
      host.sessions.require('s1').phase = 'running';
      let model = 'one';
      vi.spyOn(host, 'requireModel').mockImplementation(
        async () => ({ profile: { id: model, remoteModelId: model }, apiKey: '' }) as never,
      );
      let release!: () => void;
      let entered!: () => void;
      const response = new Promise<void>((resolve) => {
        release = resolve;
      });
      const ready = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const facts = await briefingSnapshot(host, 'w1');
      Object.defineProperty(host, 'transport', {
        value: {
          complete: async () => {
            entered();
            await response;
            return {
              text: JSON.stringify({ items: [{ ref: facts.items[0]!.ref, text: '执行中' }] }),
            };
          },
        },
      });
      const pending = generateBriefing(host, 'w1', 'changing');
      const rejected =
        change === 'cancel'
          ? expect(pending).rejects.toBeDefined()
          : expect(pending).rejects.toMatchObject({ code: 'BRIEFING_STALE' });
      await ready;
      if (change === 'model') {
        model = 'two';
      }
      if (change === 'source') {
        host.sessions.require('s1').phase = 'needs-input';
      }
      if (change === 'cancel') {
        expect(cancelBriefing(host, 'w1', 'changing')).toEqual({ cancelled: true });
      }
      release();
      await rejected;
      const { readBriefing } = await import('@/briefing.js');
      expect((await readBriefing(host, 'w1')).previous).toBeNull();
    });
  },
);

it('公开身份投影包含持续会话，普通隐藏会话不进入简报；已阅只消除终态', async () => {
  await withLocalHost(async (host) => {
    const { initializeSession } = await import('@/session-initialization.js');
    const { acknowledgeBriefing } = await import('@/briefing.js');
    await host.createWorkspace('w1', '甲');
    for (const id of ['persistent', 'internal']) {
      await host.createSession(id, 'w1');
      if (id === 'persistent') {
        await initializeSession(host, 'fixture-owner', id, 'w1', {
          presentation: { hidden: true, reusable: false, identity: { name: '示例身份' } },
        });
      } else {
        const path = await import('node:path');
        const workspace = await host.workspaceOf('w1');
        await host.process.docs.write(
          path.join(workspace.scope.paths.sessions, id, 'presentation.json'),
          JSON.stringify({ owner: 'fixture-owner', presentation: { hidden: true } }),
        );
      }
      host.sessions.require(id).phase = 'needs-input';
    }
    const source = await briefingSnapshot(host, 'w1');
    expect(source.items.map((one) => one.sessionId)).toEqual(['persistent']);
    expect(source.items[0]?.kind).toBe('decision');
    expect(await acknowledgeBriefing(host, 'w1', 'outdated')).toEqual({ accepted: false });
    expect(await acknowledgeBriefing(host, 'w1', source.revision)).toEqual({ accepted: true });
    expect((await briefingSnapshot(host, 'w1')).items).toHaveLength(1);
  });
});

it('真实控制面读事实、使用默认主模型生成，并拒绝越权参数与过期已阅', async () => {
  await withLocalHost(async (host) => {
    const { dispatchControl } = await import('@/control.js');
    await host.createWorkspace('w1', '甲');
    await host.createSession('s1', 'w1');
    host.sessions.require('s1').phase = 'running';
    const call = (method: string, params: Record<string, unknown>) =>
      dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
    expect(await call('briefing.read', { workspaceId: 'w1' })).toMatchObject({
      result: { modelReady: false },
    });
    const source = await briefingSnapshot(host, 'w1');
    await host.upsertModel(
      {
        id: 'main',
        displayName: '主模型',
        baseUrl: 'http://127.0.0.1:8080',
        model: 'main',
        fillUsage: [],
      },
      'private-key',
    );
    await host.selectModel('main');
    Object.defineProperty(host, 'transport', {
      value: {
        complete: async () => ({
          text: JSON.stringify({ items: [{ ref: source.items[0]!.ref, text: '正在执行' }] }),
        }),
      },
    });
    expect(
      await call('briefing.generate', { workspaceId: 'w1', requestId: 'rpc-call' }),
    ).toHaveProperty('result.generatedAt');
    expect(await call('briefing.snapshot', { workspaceId: 'w1', userId: 'other' })).toHaveProperty(
      'error',
    );
    expect(
      await call('briefing.acknowledge', { workspaceId: 'w1', revision: 'expired' }),
    ).toMatchObject({ result: { accepted: false } });
  });
});

it('单会话读取失败保留可读事实并声明范围不完整', async () => {
  const history = await import('@/history/history-read.js');
  const original = history.historyRecords;
  const read = vi.spyOn(history, 'historyRecords').mockImplementation(async (host, ref) => {
    if (ref.sessionId === 'broken') {
      throw new Error('存储不可读');
    }
    return original(host, ref);
  });
  try {
    await withLocalHost(async (host) => {
      await host.createWorkspace('w1', '甲');
      for (const id of ['healthy', 'broken']) {
        await host.createSession(id, 'w1');
        host.sessions.require(id).phase = 'running';
      }
      const source = await briefingSnapshot(host, 'w1');
      expect(source.items.map((one) => one.sessionId)).toEqual(['healthy']);
      expect(source.issues).toEqual([{ sessionId: 'broken', code: 'unreadable' }]);
    });
  } finally {
    read.mockRestore();
  }
});
