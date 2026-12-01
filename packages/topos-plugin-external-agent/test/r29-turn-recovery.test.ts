import { expect, it, vi } from 'vitest';
import type { SessionContext } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import { externalTurnFooterEvent } from '@/conversation-message.js';
import { EXTERNAL_PRESENTATION_EVENT } from '@/session-events.js';
import { restoreExternalTurnFooters } from '@/turn-footer-recovery.js';
import { recoverExternalPresentation } from '@/presentation-recovery.js';
import type { ExternalTask } from '@/task-types.js';

it('旧封存脚注以同键纠正，保留原事件，重复恢复不重复写入且不碰其他任务', async () => {
  const task = { id: 't1', ownerSessionId: 's1', workspaceId: 'w1' } as ExternalTask;
  const old = externalTurnFooterEvent(task, 'i1');
  const raw = structuredClone(old) as unknown as {
    payload: { display: { placement?: string; instance: { payload: { workspaceId?: string } } } };
  };
  delete raw.payload.display.placement;
  delete raw.payload.display.instance.payload.workspaceId;
  const event = (frame: AgentEvent) => ({
    value: {
      type: 'extension',
      extType: EXTERNAL_PRESENTATION_EVENT,
      payload: { taskId: 't1', instructionId: 'i1' },
      modelProjection: { version: 1, kind: 'none' },
      uiPresentation: { version: 1, kind: 'agent-events', runId: 'i1', events: [frame] },
    },
  });
  const records = [event(raw as unknown as AgentEvent)];
  const original = structuredClone(records[0]);
  const session = { log: { records: async () => records } } as unknown as SessionContext;
  const record = vi.fn(
    async (_task: ExternalTask, frames: readonly AgentEvent[], instruction?: string) => {
      expect(instruction).toBe('i1');
      records.push(event(frames[0]!));
    },
  );
  const open = vi.fn(async () => session);
  await restoreExternalTurnFooters(task, open, record);
  expect(record).toHaveBeenCalledTimes(1);
  expect(records[0]).toEqual(original);
  expect(record.mock.calls[0]?.[1][0]).toMatchObject({
    payload: {
      display: {
        key: 'turn:i1',
        placement: 'footer',
        instance: { payload: { workspaceId: 'w1' } },
      },
    },
  });
  await restoreExternalTurnFooters(task, open, record);
  await restoreExternalTurnFooters({ ...task, id: 't2' }, open, record);
  expect(record).toHaveBeenCalledTimes(1);
});

it('已带 footer 位置与工作区的新脚注，恢复不追加纠正帧', async () => {
  const task = { id: 't1', ownerSessionId: 's1', workspaceId: 'w1' } as ExternalTask;
  const records = [
    {
      value: {
        type: 'extension',
        extType: EXTERNAL_PRESENTATION_EVENT,
        payload: { taskId: 't1', instructionId: 'i1' },
        modelProjection: { version: 1, kind: 'none' },
        uiPresentation: {
          version: 1,
          kind: 'agent-events',
          runId: 'i1',
          events: [externalTurnFooterEvent(task, 'i1')],
        },
      },
    },
  ];
  const session = { log: { records: async () => records } } as unknown as SessionContext;
  const record = vi.fn(async () => {});
  await restoreExternalTurnFooters(task, async () => session, record);
  expect(record).not.toHaveBeenCalled();
});

it('恢复真实入口先修脚注，文件恢复失败不阻断脚注纠正', async () => {
  const task = {
    id: 't1',
    ownerSessionId: 's1',
    workspaceId: 'w1',
    delivery: 'conversation',
    status: 'completed',
  };
  const order: string[] = [];
  const manager = {
    recover: async () => {},
    repository: { list: async () => [task] },
    options: { journal: { readAll: async () => [] } },
  };
  await recoverExternalPresentation(manager as never, {
    restoreFooters: async () => {
      order.push('footer');
    },
    restoreVersions: async () => {
      order.push('files');
      throw new Error('测试文件不可读');
    },
    restoreFiles: async () => {},
  });
  expect(order).toEqual(['footer', 'files']);
});

it('恢复活跃任务也纠正旧轮次脚注，不必等整项任务结束', async () => {
  const restoreFooters = vi.fn(async () => {});
  const restoreVersions = vi.fn(async () => {});
  const task = { id: 't1', delivery: 'conversation', status: 'running' };
  const manager = { recover: async () => {}, repository: { list: async () => [task] } };
  await recoverExternalPresentation(manager as never, {
    restoreFooters,
    restoreVersions,
    restoreFiles: async () => {},
  });
  expect(restoreFooters).toHaveBeenCalledWith(task);
  expect(restoreVersions).not.toHaveBeenCalled();
});
