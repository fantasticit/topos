import { describe, expect, it } from 'vitest';
import {
  readRestartReadiness,
  registerRestartParticipant,
  prepareRestart,
  assertRestartAllowed,
} from '@/restart-readiness.js';
import { openWorkspace } from '@test/support.js';
import { withPreferenceHost as withHost } from '@test/preferences-fixture.js';

describe('统一重启忙碌查询', () => {
  it('未开窗口不虚构忙碌，已登记的草稿与查询失败均阻止准备', async () => {
    await withHost(async (host) => {
      expect((await readRestartReadiness(host)).ready).toBe(true);
      let blockers: readonly string[] = ['draft'];
      const release = registerRestartParticipant(host, 'client', {
        read: async () => blockers,
        prepare: async () => () => undefined,
      });
      expect((await readRestartReadiness(host)).blockers).toContain('draft');
      blockers = [];
      // 生产后台参与者已接线；空服务集合有确定的空闲状态。
      expect((await readRestartReadiness(host)).ready).toBe(true);
      registerRestartParticipant(host, 'background', {
        coverage: 'background',
        read: async () => [],
        prepare: async () => () => undefined,
      });
      const prepared = await prepareRestart(host);
      expect(prepared.snapshot.ready).toBe(true);
      expect(() => assertRestartAllowed(host)).toThrow();
      prepared.release();
      expect(() => assertRestartAllowed(host)).not.toThrow();
      release();
      registerRestartParticipant(host, 'client', async () => {
        throw new Error('offline');
      });
      expect((await readRestartReadiness(host)).ready).toBe(false);
    });
  });

  it('释放失败也解除其他屏障，注销中的参与者使准备失败', async () => {
    await withHost(async (host) => {
      let released = 0;
      registerRestartParticipant(host, 'client', {
        read: async () => [],
        prepare: async () => () => {
          released++;
        },
      });
      const unregister = registerRestartParticipant(host, 'background', {
        coverage: 'background',
        read: async () => [],
        prepare: async () => () => {
          throw new Error('release');
        },
      });
      const prepared = await prepareRestart(host);
      expect(() => prepared.release()).not.toThrow();
      prepared.release();
      expect(released).toBe(1);
      expect(() => assertRestartAllowed(host)).not.toThrow();
      unregister();
      registerRestartParticipant(host, 'background', {
        coverage: 'background',
        read: async () => [],
        prepare: async () => {
          unregisterClient();
          return () => undefined;
        },
      });
      const unregisterClient = registerRestartParticipant(host, 'other-client', {
        read: async () => [],
        prepare: async () => () => undefined,
      });
      await expect(prepareRestart(host)).rejects.toThrow();
      expect(() => assertRestartAllowed(host)).not.toThrow();
    });
  });

  it('队列、派发与待确认均为独立阻塞事实', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const session = await host.createSession('task-a', 'w1');
      registerRestartParticipant(host, 'client', async () => []);
      host.sessions.beginDispatch(session.sessionId, 'input-a');
      expect((await readRestartReadiness(host)).blockers).toContain('dispatching');
      host.sessions.releaseDispatch(session.sessionId, 'input-a');
      const answer = host.requests.parkInput(session.sessionId, 'request-a', {
        type: 'input',
        prompt: '选择',
        choices: [],
      });
      expect((await readRestartReadiness(host)).blockers).toContain('approval');
      host.requests.dropSession(session.sessionId);
      await answer;
    });
  });
});
