/**
 * **组合根装配执行记录入口的回读端口。**
 *
 * 派生会话与父会话的标识只差一段后缀，拼错了照样是一个合法的会话标识，`session.replay` 照样答得出
 * 话——答的是父会话的全文。所以判据钉在"读的正是块里交来的那条、并声明了来处"上；会话标识用核心
 * 的唯一生成点 `derivedSessionIdOf` 造，不写字面量。
 */
import { describe, expect, it, vi } from 'vitest';

import { derivedSessionIdOf } from '@topos/core/protocol';

import { derivedSessionLogPortOf } from '@/app/composition/derived-session-log.js';
import { derivedSessionReadable } from '@/features/conversation/model/transcript/derived-session-log.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const PARENT = '7f1c0b52-2f2e-4a5b-9d3c-6a0e1b2c3d4e';
const OWNER = '@fixture/plugin-example';
const DERIVED = derivedSessionIdOf(PARENT, 'fixture', 'a1');

describe('入口能不能摆', () => {
  it('只有当前会话的直接派生才摆', () => {
    expect([
      derivedSessionReadable(PARENT, DERIVED),
      // 父会话本身、别的会话的派生、还没有当前会话：都不摆。
      derivedSessionReadable(PARENT, PARENT),
      derivedSessionReadable(PARENT, derivedSessionIdOf('another', 'fixture', 'a1')),
      derivedSessionReadable('', DERIVED),
    ]).toEqual([true, false, false, false]);
  });
});

describe('组合根装配这个入口', () => {
  it('回读时带上工作区与来处，不让宿主靠"当前选中哪个"去猜', async () => {
    const call = vi.fn(async () => ({ replay: { events: 0, runs: [] } }));
    const bridge = { call } as unknown as HostBridge;

    const port = derivedSessionLogPortOf(bridge, 'w2', PARENT);
    expect(port?.parentSessionId).toBe(PARENT);
    await port?.load(DERIVED, OWNER);

    expect(call.mock.calls).toEqual([
      [
        'session.replay',
        {
          sessionId: DERIVED,
          workspaceId: 'w2',
          // 声明来处：宿主据此核对它确是这条对话派生出的、归这个插件的会话。
          parentSessionId: PARENT,
          ownerPluginId: OWNER,
        },
      ],
    ]);
  });

  it('没连上后台服务、或者还没有当前会话时整个不给这个端口', () => {
    const bridge = { call: vi.fn() } as unknown as HostBridge;

    expect([
      derivedSessionLogPortOf(undefined, 'w2', PARENT),
      derivedSessionLogPortOf(bridge, 'w2', null),
    ]).toEqual([undefined, undefined]);
  });
});
