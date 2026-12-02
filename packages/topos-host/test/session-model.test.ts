/**
 * **模型的选择是会话级的：这个会话用哪个，不改全局默认。**
 *
 * 界面上那个下拉在输入框旁边，用户在一个会话里挑了 B，意思是"这一段对话用 B"，
 * 不是"从此以后都用 B"。改写全局的话，他开着的另一个会话会在下一轮悄悄换掉模型，
 * 而那边界面上显示的还是 A。
 *
 * 判据落在**传输层收到的请求**上：那是模型真正被调用的那一份。断言
 * `listModels().currentId` 只能证明"全局没变"，证明不了"这次真的用了 B"。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';

import { openWorkspace } from './support.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-sess-model-'));
  dirs.push(made);
  return made;
}

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * **受控端点**：第一次调用挂住，直到 `release()`。
 *
 * 不挂住的话第一句可能在第二句 submit 之前就跑完了，第二句就不走队列——
 * 那条用例于是变成时序赌博，实测过：把重投的档案透传去掉它照样绿。
 */
function gatedTransport(): ModelTransport & {
  readonly requests: TransportRequest[];
  release(): void;
} {
  const requests: TransportRequest[] = [];
  let open = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {
    id: 'gated',
    requests,
    release: () => {
      open();
    },
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      if (requests.length === 1) {
        await gate;
      }
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 配两个档案，选中第一个作为全局默认。 */
async function provisionTwo(host: ToposHost): Promise<void> {
  await host.upsertModel(
    { id: 'p1', displayName: '甲', baseUrl: 'http://127.0.0.1:9', model: '甲模型', fillUsage: [] },
    'sk-1',
  );
  await host.upsertModel(
    { id: 'p2', displayName: '乙', baseUrl: 'http://127.0.0.1:9', model: '乙模型', fillUsage: [] },
    'sk-2',
  );
  await host.selectModel('p1');
}

/** 等这一轮真的收场——`submit` 只负责派活，它返回时 run 往往刚开始。 */
function settledOf(host: ToposHost, sessionId: string): Promise<void> {
  let started = false;
  return new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      const status = envelope as { type?: string; sessionId?: string; phase?: string };
      if (status.type !== 'status' || status.sessionId !== sessionId) {
        return;
      }
      if (status.phase === 'running') {
        started = true;
      } else if (status.phase === 'idle' && started) {
        stop();
        resolve();
      }
    });
  });
}

describe('会话级模型', () => {
  it('提交时点名哪个档案，这次就用哪个', async () => {
    const home = await tempHome();
    const transport = recordingTransport();
    const host = new ToposHost({ home, homedir: home, env: {}, transport });
    try {
      await openWorkspace(host);
      await provisionTwo(host);
      await host.createSession('s1', 'w1');

      const settled = settledOf(host, 's1');
      await host.submit('s1', '干点活', 'workspace-write', 'p2');
      await settled;

      // 全局默认是甲，这次点名了乙。
      expect(transport.requests[0]?.model).toBe('乙模型');
    } finally {
      await host.dispose();
    }
  });

  it('**不改全局默认**——另一个开着的会话不该在下一轮悄悄换模型', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {}, transport: recordingTransport() });
    try {
      await openWorkspace(host);
      await provisionTwo(host);
      await host.createSession('s1', 'w1');

      const settled = settledOf(host, 's1');
      await host.submit('s1', '干点活', 'workspace-write', 'p2');
      await settled;

      expect((await host.listModels()).currentId).toBe('p1');
    } finally {
      await host.dispose();
    }
  });

  it('不点名就用全局默认——现有行为一个字不变', async () => {
    const home = await tempHome();
    const transport = recordingTransport();
    const host = new ToposHost({ home, homedir: home, env: {}, transport });
    try {
      await openWorkspace(host);
      await provisionTwo(host);
      await host.createSession('s1', 'w1');

      const settled = settledOf(host, 's1');
      await host.submit('s1', '干点活', 'workspace-write');
      await settled;

      expect(transport.requests[0]?.model).toBe('甲模型');
    } finally {
      await host.dispose();
    }
  });

  it('排队的那一句沿用同一个档案——连发两句不该第二句换了模型', async () => {
    const home = await tempHome();
    const transport = gatedTransport();
    const host = new ToposHost({ home, homedir: home, env: {}, transport });
    try {
      await openWorkspace(host);
      await provisionTwo(host);
      await host.createSession('s1', 'w1');

      // 第一句被端点挂住，于是第二句**一定**进队列，跑完之后由 driver 自己重投。
      await host.submit('s1', '第一句', 'workspace-write', 'p2');
      const settled = settledOf(host, 's1');
      await host.submit('s1', '第二句', 'workspace-write', 'p2');
      transport.release();
      await settled;
      // 重投是在 `finally` 里发起的，再等一轮让第二次请求真的发出去。
      while (transport.requests.length < 2) {
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      }

      // 退回全局默认的话，第二次会是甲。
      expect(transport.requests.map((one) => one.model)).toEqual(['乙模型', '乙模型']);
    } finally {
      await host.dispose();
    }
  });

  it('点了一个不存在的档案就报错——静默退回默认会让用户以为自己用的是别的模型', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {}, transport: recordingTransport() });
    try {
      await openWorkspace(host);
      await provisionTwo(host);
      await host.createSession('s1', 'w1');

      await expect(host.submit('s1', '干点活', 'workspace-write', '没有这个')).rejects.toThrow();
    } finally {
      await host.dispose();
    }
  });
});
