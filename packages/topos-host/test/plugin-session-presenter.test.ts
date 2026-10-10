/**
 * 会话呈现端口的宿主一半（U18）：**先写后发**。
 *
 * - 落盘的是一条以调用方命名空间命名的扩展事件，封存 `agent-events` 展示判定与 `none`
 *   模型判定——这些帧永不进模型请求；
 * - 推给在线客户端的帧与落盘的帧同一批，按 (会话, 轮次) 连续编号；
 * - `record` 只落盘、`live` 只推送、`transcript: false` 只落盘不上屏且不许与 `live` 同用；
 * - 帧不合规、载荷不是 JSON 对象时整次拒绝，一字不写。
 */
import { openSessionContext, type AgentEvent } from '@topos/core';
import { pluginEventType } from '@topos/plugin-contract';
import { describe, expect, it, vi } from 'vitest';

import type { ToposHost } from '@/host.js';
import {
  PluginPresentationInvalidError,
  createPluginSessionPresenter,
} from '@/plugin-session-presenter.js';

import { openWorkspace, withHost } from './support.js';

const PLUGIN = { id: '@fixture/presenter', version: '1.0.0', generation: 1 };
const TARGET = { sessionId: 's1', workspaceId: 'w1' };
const FRAMES: readonly AgentEvent[] = [
  { type: 'notice', level: 'info', code: 'fixture.one', message: '一' },
  { type: 'notice', level: 'info', code: 'fixture.two', message: '二' },
];

async function prepared(host: ToposHost) {
  await openWorkspace(host);
  await host.createSession('s1', 'w1');
  const emitted: { sessionId: string; frame: Record<string, unknown> }[] = [];
  vi.spyOn(host, 'emitFrame').mockImplementation((sessionId, frame) => {
    emitted.push({ sessionId, frame: frame as unknown as Record<string, unknown> });
  });
  return { emitted, presenter: createPluginSessionPresenter(host, PLUGIN) };
}

async function presentationsOf(host: ToposHost, sessionId = 's1') {
  const session = openSessionContext(await host.workspaceOf('w1'), { sessionId });
  try {
    const records = await session.log.records();
    return records
      .map((record) => record.value as unknown as Record<string, unknown>)
      .filter((event) => event.extType === pluginEventType(PLUGIN.id, 'presentation'));
  } finally {
    session.dispose();
  }
}

describe('会话呈现端口', () => {
  it('缺省先落盘再推送：事件封存展示判定与 none 模型判定，帧按轮次连续编号', async () => {
    await withHost(async (host) => {
      const { emitted, presenter } = await prepared(host);
      const payload = { cursor: 3 };

      await presenter.present(TARGET, FRAMES, { runId: 'r1', payload });
      await presenter.present(TARGET, FRAMES.slice(0, 1), { runId: 'r1' });

      const recorded = await presentationsOf(host);
      expect(recorded).toHaveLength(2);
      expect(recorded[0]).toMatchObject({
        type: 'extension',
        payload: { cursor: 3 },
        modelProjection: { version: 1, kind: 'none' },
        uiPresentation: { version: 1, kind: 'agent-events', events: FRAMES, runId: 'r1' },
      });
      expect(recorded[1]?.payload).toEqual({});
      expect(emitted.map((one) => one.sessionId)).toEqual(['s1', 's1', 's1']);
      const seqs = emitted.map((one) => one.frame.seq as number);
      expect(seqs).toEqual([seqs[0], (seqs[0] ?? 0) + 1, (seqs[0] ?? 0) + 2]);
      expect(emitted.map((one) => one.frame.event)).toEqual([...FRAMES, FRAMES[0]]);
    });
  });

  it('record 只落盘，live 只推送', async () => {
    await withHost(async (host) => {
      const { emitted, presenter } = await prepared(host);

      await presenter.present(TARGET, FRAMES, { delivery: 'record' });
      expect(await presentationsOf(host)).toHaveLength(1);
      expect(emitted).toEqual([]);

      await presenter.present(TARGET, FRAMES, { delivery: 'live' });
      expect(await presentationsOf(host)).toHaveLength(1);
      expect(emitted).toHaveLength(FRAMES.length);
    });
  });

  it('transcript: false 只落盘不推送，且封存在事件上；与 live 同用时整次拒绝', async () => {
    await withHost(async (host) => {
      const { emitted, presenter } = await prepared(host);

      await presenter.present(TARGET, FRAMES, { transcript: false });
      const recorded = await presentationsOf(host);
      expect(recorded[0]?.uiPresentation).toMatchObject({ transcript: false });
      expect(emitted).toEqual([]);

      await expect(
        presenter.present(TARGET, FRAMES, { transcript: false, delivery: 'live' }),
      ).rejects.toBeInstanceOf(PluginPresentationInvalidError);
      expect(emitted).toEqual([]);
    });
  });

  it('等价呈现与归并键原样封存', async () => {
    await withHost(async (host) => {
      const { presenter } = await prepared(host);
      const portable: readonly AgentEvent[] = [FRAMES[0] as AgentEvent];

      await presenter.present(TARGET, FRAMES, { portable, correlation: { key: 'k1' } });

      expect((await presentationsOf(host))[0]?.uiPresentation).toMatchObject({
        portable,
        correlation: { key: 'k1' },
      });
    });
  });

  it('帧不合规或载荷不是 JSON 对象时整次拒绝，一字不写', async () => {
    await withHost(async (host) => {
      const { emitted, presenter } = await prepared(host);

      await expect(
        presenter.present(TARGET, [{ type: 'run.started' } as unknown as AgentEvent]),
      ).rejects.toBeInstanceOf(PluginPresentationInvalidError);
      for (const payload of [[1], 'text', null]) {
        await expect(
          presenter.present(TARGET, FRAMES, { payload: payload as never }),
        ).rejects.toMatchObject({ code: 'PLUGIN_PRESENTATION_INVALID' });
      }

      expect(await presentationsOf(host)).toEqual([]);
      expect(emitted).toEqual([]);
    });
  });

  it('这台宿主上不在该工作区的会话只落盘，不推给任何客户端', async () => {
    await withHost(async (host) => {
      const { emitted, presenter } = await prepared(host);

      await presenter.present({ sessionId: 's-elsewhere', workspaceId: 'w1' }, FRAMES);

      expect(await presentationsOf(host, 's-elsewhere')).toHaveLength(1);
      expect(emitted).toEqual([]);
    });
  });
});
