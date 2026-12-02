import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';
import { readModelDoc } from '@/model-doc.js';
import { thinkingForRun, thinkingSnapshotOf } from '@/thinking-snapshot.js';

const homes: string[] = [];
const hosts: ToposHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()));
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

const THINKING = {
  kind: 'levels' as const,
  mapping: 'reasoning_effort' as const,
  defaultValue: 'low',
  options: [
    { value: 'low', enabled: true },
    { value: 'ultra', enabled: true },
    { value: 'none', enabled: true, off: true },
  ],
};

async function rpc(host: ToposHost, method: string, params: Record<string, unknown> = {}) {
  const response = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  if ('error' in response) {
    throw new Error(JSON.stringify(response.error));
  }
  return response.result as Record<string, unknown>;
}

async function provision(transport?: ModelTransport) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-thinking-'));
  homes.push(home);
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    ...(transport === undefined ? {} : { transport }),
  });
  hosts.push(host);
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  await host.createSession('s1', 'w1');
  const channel = await rpc(host, 'model.channel.upsert', {
    displayName: '本地模型',
    baseUrl: 'http://127.0.0.1:9',
    auth: 'none',
  });
  const created = await rpc(host, 'model.profile.create-many', {
    profiles: [
      {
        channelId: channel.id,
        displayName: '模型 A',
        remoteModelId: 'model-a',
        purpose: 'chat',
        inputModalities: ['text'],
        outputModalities: ['text'],
        defaults: {},
        thinking: THINKING,
      },
    ],
    defaultProfileIndex: 0,
  });
  return { host, profileId: (created.ids as string[])[0]! };
}

function gatedTransport() {
  const requests: TransportRequest[] = [];
  let release = () => undefined as void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const transport: ModelTransport = {
    id: 'thinking-recorder',
    async *stream(request): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      const first = requests.length === 1;
      if (first) {
        await gate;
      }
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (first) {
        yield { type: 'reasoning_delta', text: '需要先读取文件。' };
        yield { type: 'tool_call_start', callId: 'read-1', name: 'Read' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'read-1',
          partialJson: '{"path":"instructions.txt"}',
        };
        yield { type: 'tool_call_end', callId: 'read-1' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '完成' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
  return { transport, requests, release };
}

describe('思考设置的宿主接线', () => {
  it('RPC 保存和读取原生配置，非法选项在启动前拒绝', async () => {
    const { host, profileId } = await provision();
    const listed = await rpc(host, 'model.list');
    expect(listed.profiles).toMatchObject([{ id: profileId, thinking: THINKING }]);
    expect((await readModelDoc(host.process.docs)).profiles[0]?.thinking).toEqual(THINKING);
    await expect(
      host.submit('s1', '继续', 'read-only', profileId, undefined, undefined, 'unknown'),
    ).rejects.toThrow();
    expect(host.sessions.require('s1').phase).toBe('idle');
  });

  it('同一轮工具前后及已排队请求使用提交快照，后续提交使用新默认值', async () => {
    const recorder = gatedTransport();
    const { host, profileId } = await provision(recorder.transport);
    try {
      await rpc(host, 'session.submit', {
        sessionId: 's1',
        text: '读取文件',
        sandboxMode: 'read-only',
        modelProfileId: profileId,
        thinkingValue: 'ultra',
      });
      await vi.waitFor(() => expect(recorder.requests).toHaveLength(1));
      await host.submit('s1', '下一轮', 'read-only');
      const profile = (await readModelDoc(host.process.docs)).profiles[0]!;
      await rpc(host, 'model.profile.update', {
        ...profile,
        thinking: { ...THINKING, defaultValue: 'none' },
      });
      recorder.release();
      await vi.waitFor(
        () => {
          expect({
            efforts: recorder.requests.map((request) => request.thinking),
            phase: host.sessions.require('s1').phase,
          }).toEqual({
            efforts: [{ effort: 'ultra' }, { effort: 'ultra' }, { effort: 'low' }],
            phase: 'idle',
          });
          expect(host.sessions.require('s1').phase).toBe('idle');
        },
        { timeout: 10_000 },
      );
      expect(recorder.requests.map((request) => request.thinking)).toEqual([
        { effort: 'ultra' },
        { effort: 'ultra' },
        { effort: 'low' },
      ]);
      expect(recorder.requests[1]?.messages.flatMap((message) => message.content)).toContainEqual({
        kind: 'reasoning',
        text: '需要先读取文件。',
      });
      await host.submit('s1', '使用新默认值', 'read-only');
      await vi.waitFor(() => expect(recorder.requests).toHaveLength(4));
      expect(recorder.requests[3]?.thinking).toEqual({ effort: 'none' });
      await vi.waitFor(() => expect(host.sessions.require('s1').phase).toBe('idle'));
    } finally {
      recorder.release();
    }
  });

  it('快照拒绝应用到变更后的端点，空快照不会被后加默认值覆盖', async () => {
    const { host, profileId } = await provision();
    const { profile } = await host.requireModel(profileId);
    const snapshot = thinkingSnapshotOf(profile);
    expect(() => thinkingForRun({ ...profile, remoteModelId: 'model-b' }, snapshot)).toThrow();
    expect(() =>
      thinkingForRun({ ...profile, baseUrl: 'http://127.0.0.1:10' }, snapshot),
    ).toThrow();
    expect(thinkingForRun(profile, { ...snapshot, request: null })).toEqual({});
  });
});

it('未配置思考的排队输入在模型变更后仍执行，且不套用新默认值', async () => {
  const recorder = gatedTransport();
  const { host, profileId } = await provision(recorder.transport);
  const profile = { ...(await readModelDoc(host.process.docs)).profiles[0]! };
  delete profile.thinking;
  await rpc(host, 'model.profile.update', profile);
  try {
    await host.submit('s1', '第一条', 'read-only');
    await vi.waitFor(() => expect(recorder.requests).toHaveLength(1));
    await host.submit('s1', '第二条', 'read-only');
    await rpc(host, 'model.profile.update', {
      ...profile,
      remoteModelId: 'model-b',
      thinking: THINKING,
    });
    recorder.release();
    await vi.waitFor(
      () => {
        expect(recorder.requests).toHaveLength(3);
        expect(host.sessions.require('s1').phase).toBe('idle');
      },
      { timeout: 10_000 },
    );
    expect(recorder.requests[2]).toMatchObject({ model: 'model-b' });
    expect(recorder.requests[2]?.thinking).toBeUndefined();
    expect(recorder.requests[2]?.messages.flatMap((message) => message.content)).toContainEqual({
      kind: 'text',
      text: '第二条',
    });
    expect(host.sessions.queueOf('s1')).toHaveLength(0);
    expect((await host.requireModel(profileId)).profile.thinking).toEqual(THINKING);
  } finally {
    recorder.release();
  }
});

it('外部输入标识仍负责去重，思考覆盖不会占用标识参数', async () => {
  const recorder = gatedTransport();
  const { host, profileId } = await provision(recorder.transport);
  try {
    await host.submit('s1', '外部输入', 'read-only', profileId, undefined, 'external-1', 'ultra');
    await host.submit('s1', '重复输入', 'read-only', profileId, undefined, 'external-1', 'none');
    expect(host.sessions.queueOf('s1')).toHaveLength(0);
    await vi.waitFor(() => expect(recorder.requests).toHaveLength(1));
    expect(recorder.requests[0]?.thinking).toEqual({ effort: 'ultra' });
    recorder.release();
    await vi.waitFor(() => expect(host.sessions.require('s1').phase).toBe('idle'));
    expect(recorder.requests).toHaveLength(2);
  } finally {
    recorder.release();
  }
});
