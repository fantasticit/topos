/**
 * 后台进程那两条 RPC 的客户端一侧。
 *
 * 这一层只做三件事：**把参数送对、把回来的东西过一道闸、失败原样往上抛**。
 * 过闸的理由与其他线上记录那几处一字不差——线上那份 JSON 是另一个进程给的，一条形状不对的记录
 * 不该让整节渲染炸掉，也不该被当成一条真的进程摆上屏。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  listBackgroundProcesses,
  stopBackgroundProcess,
} from '@/features/conversation/data/activity/background-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function bridgeOf(reply: unknown | (() => unknown)): {
  bridge: HostBridge;
  calls: { method: string; params?: Record<string, unknown> }[];
} {
  const calls: { method: string; params?: Record<string, unknown> }[] = [];
  const call = vi.fn((method: string, params?: Record<string, unknown>) => {
    calls.push(params === undefined ? { method } : { method, params });
    return Promise.resolve(typeof reply === 'function' ? (reply as () => unknown)() : reply);
  });
  return { bridge: { call } as unknown as HostBridge, calls };
}

describe('列出这条会话上的后台进程', () => {
  it('点名会话，不让宿主去猜「当前那条」', async () => {
    const { bridge, calls } = bridgeOf({ processes: [] });

    await listBackgroundProcesses(bridge, 's1');

    expect(calls[0]?.params).toEqual({ sessionId: 's1' });
  });

  it('把每一条的命令、状态与起始时刻带回来', async () => {
    const { bridge } = bridgeOf({
      processes: [{ id: 'bg_1', command: 'pnpm dev', status: 'running', startedAt: 12 }],
    });

    const rows = await listBackgroundProcesses(bridge, 's1');

    expect(rows).toEqual([{ id: 'bg_1', command: 'pnpm dev', status: 'running', startedAt: 12 }]);
  });

  it('形状不对的那几条丢掉，不让一条坏记录把整节渲染带下水', async () => {
    const { bridge } = bridgeOf({
      processes: [
        { id: 'bg_1', command: 'pnpm dev', status: 'running', startedAt: 1 },
        { id: 'bg_2', status: 'running', startedAt: 2 },
        null,
        { id: 'bg_3', command: 'x', status: 'exited', startedAt: 'nope' },
      ],
    });

    const rows = await listBackgroundProcesses(bridge, 's1');

    expect(rows.map((one) => one.id)).toEqual(['bg_1']);
  });

  it('回的根本不是那个形状时退成空清单，不抛', async () => {
    const { bridge } = bridgeOf('nope');

    expect(await listBackgroundProcesses(bridge, 's1')).toEqual([]);
  });

  it('退出码与收场原因有就带，没有就不凭空补一个', async () => {
    const { bridge } = bridgeOf({
      processes: [
        { id: 'a', command: 'x', status: 'exited', startedAt: 1, exitCode: 3 },
        { id: 'b', command: 'y', status: 'killed', startedAt: 2, exitCode: null },
        { id: 'c', command: 'z', status: 'failed', startedAt: 3, reason: 'ENOENT' },
      ],
    });

    const rows = await listBackgroundProcesses(bridge, 's1');

    expect(rows.map((one) => one.exitCode)).toEqual([3, null, undefined]);
    expect(rows.map((one) => one.reason)).toEqual([undefined, undefined, 'ENOENT']);
  });

  it('宿主那边失败时原样往上抛——一次失败与「一条都没有」在屏幕上同形', async () => {
    const boom = new Error('后台服务没有答复本次请求');
    const bridge = { call: () => Promise.reject(boom) } as unknown as HostBridge;

    await expect(listBackgroundProcesses(bridge, 's1')).rejects.toBe(boom);
  });
});

describe('停掉一条后台进程', () => {
  it('会话与进程两个都要点名', async () => {
    const { bridge, calls } = bridgeOf({
      process: { id: 'bg_1', command: 'x', status: 'killed', startedAt: 1 },
    });

    await stopBackgroundProcess(bridge, 's1', 'bg_1');

    expect(calls[0]?.params).toEqual({ sessionId: 's1', processId: 'bg_1' });
  });

  it('失败原样往上抛，由界面去摆那句三段式的话', async () => {
    const boom = new Error('未能停止这个后台进程');
    const bridge = { call: () => Promise.reject(boom) } as unknown as HostBridge;

    await expect(stopBackgroundProcess(bridge, 's1', 'bg_1')).rejects.toBe(boom);
  });
});
