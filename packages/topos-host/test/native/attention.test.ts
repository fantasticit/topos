import { describe, expect, it } from 'vitest';
import { AttentionRouter } from '@/native/attention.js';
import { ProcessObservation } from '@/native/process-monitor.js';

describe('提醒出口与进程身份', () => {
  it('浮窗须确认可见才承接提醒，重放不重复发声，失败仍有系统出口', () => {
    const router = new AttentionRouter();
    const event = { eventId: 'event-a', revision: 1, kind: 'attention' as const };
    expect(
      router.route(event, {
        foreground: false,
        statusVisible: false,
        notifications: true,
        privacy: false,
      }),
    ).toEqual({ outlet: 'system', sound: true });
    expect(
      router.route(event, {
        foreground: false,
        statusVisible: true,
        notifications: true,
        privacy: false,
      }),
    ).toEqual({ outlet: 'status', sound: false });
    expect(
      router.route(
        { ...event, kind: 'error', eventId: 'error-a' },
        { foreground: true, statusVisible: true, notifications: true, privacy: false },
      ).outlet,
    ).toBe('system');
  });
  it('PID复用后不能调用旧句柄，首次CPU未知，真实退出后移除', async () => {
    let birth = 'birth-a';
    let stops = 0;
    let exit!: () => void;
    const exited = new Promise<{ code: number }>((resolve) => {
      exit = () => resolve({ code: 0 });
    });
    const monitor = new ProcessObservation(
      async () => [{ pid: 100, ppid: 1, startIdentity: 'same-second', rssBytes: 1024, cpuMs: 0 }],
      Date.now,
      async () => birth,
    );
    monitor.available = true;
    await monitor.register(
      {
        exited,
        write: async () => {},
        end() {},
        stop: async () => {
          stops++;
          exit();
        },
      },
      100,
      { kind: 'run', id: 'run-a' },
    );
    const sample = await monitor.read();
    expect(sample.entries[0]?.cpuPercent).toBeNull();
    birth = 'birth-b';
    await expect(
      monitor.terminate(sample.entries[0]!.opaqueRef, sample.revision),
    ).rejects.toThrow();
    expect(stops).toBe(0);
    exit();
    await exited;
    expect((await monitor.read()).entries).toHaveLength(0);
  });
});

import { withPreferenceHost } from '@test/preferences-fixture.js';
import { openWorkspace } from '@test/support.js';
import { nativeAttentionOf } from '@/native/attention.js';
import { handleDesktopPrivacy } from '@/desktop-privacy-rpc.js';

it('同一请求两个出口只有第一份决定生效，隐私覆盖时不签发可执行动作', async () => {
  await withPreferenceHost(async (host) => {
    await openWorkspace(host);
    await host.createSession('task-a', 'w1');
    const pending = host.requests.parkPermission('task-a', 'request-a', {
      type: 'permission',
      command: 'pwd',
      effect: 'read',
      violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'read' },
    });
    const ownerA = {},
      ownerB = {};
    const attention = nativeAttentionOf(host);
    const a = attention.read(ownerA, 'w1', 'task-a')[0]!;
    const b = attention.read(ownerB, 'w1', 'task-a')[0]!;
    expect(attention.answer(ownerA, a.requestRevision, 'allowed-once')).toEqual({ accepted: true });
    expect(attention.answer(ownerB, b.requestRevision, 'rejected')).toEqual({ accepted: false });
    await expect(pending).resolves.toMatchObject({ decision: 'allowed-once' });
    const next = host.requests.parkPermission('task-a', 'request-b', {
      type: 'permission',
      command: 'pwd',
      effect: 'read',
      violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'read' },
    });
    handleDesktopPrivacy(host, 'desktop.privacy.cover', {});
    expect(attention.read(ownerA, 'w1', 'task-a')[0]).toMatchObject({
      actionable: false,
      actions: [],
      detail: null,
    });
    host.requests.dropSession('task-a');
    await next;
  });
});
