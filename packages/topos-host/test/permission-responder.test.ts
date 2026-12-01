/**
 * **主循环与插件执行方共用的权限应答通道：闸门不再等时把卡片收掉。**
 *
 * 修的是主路径的一个现存口子：审批超时后闸门已判拒，停在 `RequestHub` 上的槽却留到运行收尾，
 * 卡片仍可点，`session.answer` 还会回 ok。判据落在待答名单与迟到点击的返回值上。
 */
import { expect, it, vi } from 'vitest';

import { openSessionContext } from '@topos/core';
import { createApprovalGate } from '@topos/core/extension';

import { hostPermissionResponder } from '@/permission-responder.js';

import { openWorkspace, withHost } from './support.js';

const IMMEDIATE = () => ({ expired: Promise.resolve(), cancel: () => {} });

it('审批超时：卡片随即收掉，待答名单广播为空，迟到的点击回 false', async () => {
  await withHost(async (host) => {
    await openWorkspace(host);
    await host.createSession('s1', 'w1');
    vi.spyOn(host, 'emitFrame').mockImplementation(() => undefined);
    const broadcast = vi.spyOn(host, 'broadcast');
    const workspace = await host.workspaceOf('w1');
    const session = openSessionContext(workspace, { sessionId: 's1' });
    let parkedId: string | undefined;
    const gate = createApprovalGate({
      guard: () => ({ kind: 'network.egress', host: 'localhost' }),
      policy: host.security.policyFor({
        workspaceId: 'w1',
        session: session.log,
        unattended: false,
      }),
      timer: IMMEDIATE,
      permission: hostPermissionResponder(host, 's1', host.journalOf('s1', 'run-1'), {
        parked: (id) => {
          parkedId = id;
        },
      }),
    });

    const outcome = await gate.authorize({ callId: 'c1', toolName: 'Fetch', input: {} });

    expect(outcome).toMatchObject({ decision: 'rejected', cause: 'timeout' });
    expect(parkedId).toBeDefined();
    expect(host.requests.list('s1')).toEqual([]);
    expect(broadcast).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 's1', pending: [] }),
    );
    expect(
      host.answerRequest('s1', parkedId!, { type: 'permission', decision: 'allowed-once' }),
    ).toBe(false);
    await session.dispose();
  });
});

it('答复先到：收卡是空操作，不多发一次待答名单', async () => {
  await withHost(async (host) => {
    await openWorkspace(host);
    await host.createSession('s1', 'w1');
    vi.spyOn(host, 'emitFrame').mockImplementation(() => undefined);
    const workspace = await host.workspaceOf('w1');
    const session = openSessionContext(workspace, { sessionId: 's1' });
    const gate = createApprovalGate({
      guard: () => ({ kind: 'network.egress', host: 'localhost' }),
      policy: host.security.policyFor({
        workspaceId: 'w1',
        session: session.log,
        unattended: false,
      }),
      permission: hostPermissionResponder(host, 's1', host.journalOf('s1', 'run-1'), {
        parked: (id) => {
          queueMicrotask(() =>
            host.answerRequest('s1', id, { type: 'permission', decision: 'cancelled' }),
          );
        },
      }),
    });
    const broadcast = vi.spyOn(host, 'broadcast');

    await expect(
      gate.authorize({ callId: 'c1', toolName: 'Fetch', input: {} }),
    ).resolves.toMatchObject({
      decision: 'cancelled',
    });

    const pendingBroadcasts = broadcast.mock.calls.filter(([envelope]) => 'pending' in envelope);
    expect(pendingBroadcasts).toHaveLength(1);
    await session.dispose();
  });
});
