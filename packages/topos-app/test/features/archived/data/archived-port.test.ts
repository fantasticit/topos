/**
 * **归档页与宿主之间那层。**
 *
 * 两件事在这里守住，各自都有一个"坏了没人响"的形态：
 *
 * - **方法名**：它在界面与宿主两侧各写一遍，中间没有共享常量。把四个名字同时改错，
 *   界面所有用例照旧全绿（端口在组件用例里是被 mock 掉的）。
 * - **解析**：宿主的回执经 JSON-RPC 来，形状是 `unknown`。三个可选字段一个都不能补
 *   默认值——补一个 0 会把"答不出归档时刻"画成 1970 年 1 月 1 日。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  asArchivedPage,
  asPurgeOutcome,
  createArchivedPort,
} from '@/features/archived/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function fakeBridge(reply: unknown = { tasks: [], unreadable: [] }, fails = false) {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  const bridge = {
    calls,
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      calls.push({ method, ...(params === undefined ? {} : { params }) });
      if (fails) {
        throw new Error('连接已断开');
      }
      return reply;
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  };
  return bridge as typeof bridge & HostBridge;
}

describe('方法名与范围', () => {
  it('四条方法名与宿主注册的一致', async () => {
    const bridge = fakeBridge();
    const port = createArchivedPort(bridge);

    await port.list('w1');
    await port.unarchive({ sessionId: 's1', workspaceId: 'w1' });
    await port.remove({ sessionId: 's1', workspaceId: 'w1' });
    await port.purge('w1');

    expect(bridge.calls.map((one) => one.method)).toEqual([
      'session.list-archived',
      'session.unarchive',
      'session.delete-archived',
      'session.purge-archived',
    ]);
  });

  it('"全部工作区"这一档不带 workspaceId，空串也不带', async () => {
    const bridge = fakeBridge();
    const port = createArchivedPort(bridge);

    await port.list(undefined);
    await port.list('');
    await port.purge(undefined);

    // 带一个空串过去会被宿主当成一个名叫空串的工作区：找不到，列表因此永远是空的。
    expect(bridge.calls.every((one) => one.params?.workspaceId === undefined)).toBe(true);
  });
});

describe('恢复之后要让任务列表跟着变', () => {
  /*
   * **端到端实测出来的洞。** 归档页里恢复一条任务，宿主那边确实恢复了（归档页不再有它、
   * 盘上标记也清了），但**侧边栏的任务列表纹丝不动**——它是另一份状态，只有重新
   * `session.list` 才会变。用户看到的是"点了恢复，任务没回来"，而 `spec` 写的是
   * "该任务回到任务列表"。
   *
   * 组件用例照不出它：那一层的端口是 mock 的，侧栏根本不在视野里。
   */
  it('恢复成功之后招呼一次', async () => {
    const bridge = fakeBridge();
    const changed = vi.fn();

    await createArchivedPort(bridge, changed).unarchive({ sessionId: 's1', workspaceId: 'w1' });

    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('删除与清空不招呼——它们动的都是任务列表里本来就没有的东西', async () => {
    const bridge = fakeBridge({ deleted: 1, failed: 0 });
    const changed = vi.fn();
    const port = createArchivedPort(bridge, changed);

    await port.remove({ sessionId: 's1', workspaceId: 'w1' });
    await port.purge('w1');

    // 重拉一次必然拿回同一份列表：白付一趟 RPC，还会在"删成功、列失败"时弹一条
    // 与用户这次动作无关的错误。
    expect(changed).not.toHaveBeenCalled();
  });

  it('只列一列不算改动，不必惊动任务列表', async () => {
    const bridge = fakeBridge();
    const changed = vi.fn();

    await createArchivedPort(bridge, changed).list('w1');

    expect(changed).not.toHaveBeenCalled();
  });

  it('失败时不招呼——什么都没变，重拉一次只会让人以为变了', async () => {
    const changed = vi.fn();

    await expect(
      createArchivedPort(fakeBridge(undefined, true), changed).unarchive({
        sessionId: 's1',
        workspaceId: 'w1',
      }),
    ).rejects.toThrow();

    expect(changed).not.toHaveBeenCalled();
  });
});

describe('解析宿主回执', () => {
  it('缺席的可选字段保持缺席，不补默认值', () => {
    const page = asArchivedPage({
      tasks: [{ sessionId: 's1', workspaceId: 'w1' }],
      unreadable: [],
    });

    expect(page.tasks[0]).toEqual({ sessionId: 's1', workspaceId: 'w1' });
  });

  it('丢掉认不出的行，保住认得出的那些', () => {
    const page = asArchivedPage({
      tasks: [
        null,
        'x',
        { workspaceId: 'w1' },
        { sessionId: 's1', workspaceId: 'w1', title: '有标题', archivedAt: 12 },
      ],
      unreadable: ['w2', 7],
    });

    expect(page.tasks).toEqual([
      { sessionId: 's1', workspaceId: 'w1', title: '有标题', archivedAt: 12 },
    ]);
    expect(page.unreadable).toEqual(['w2']);
  });

  it('答不出的时刻不算数：NaN、字符串、空标题都当缺席', () => {
    const page = asArchivedPage({
      tasks: [
        { sessionId: 's1', workspaceId: 'w1', title: '', archivedAt: NaN, createdAt: '昨天' },
      ],
    });

    expect(page.tasks[0]).toEqual({ sessionId: 's1', workspaceId: 'w1' });
  });

  it('整份回执认不出时给一页空的，而不是抛', () => {
    expect(asArchivedPage(null)).toEqual({ tasks: [], unreadable: [] });
    expect(asArchivedPage({ tasks: 'nope' })).toEqual({ tasks: [], unreadable: [] });
  });

  it('清空的回执答不上来时按"一条都没删"算，不许把失败读成成功', () => {
    expect(asPurgeOutcome({ deleted: 3, failed: 1 })).toEqual({ deleted: 3, failed: 1 });
    expect(asPurgeOutcome(undefined)).toEqual({ deleted: 0, failed: 0 });
    expect(asPurgeOutcome({ deleted: '3' })).toEqual({ deleted: 0, failed: 0 });
  });
});
