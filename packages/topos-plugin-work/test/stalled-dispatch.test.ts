import { describe, expect, it, vi } from 'vitest';

import { rollbackStalledWorkDispatch } from '@/stalled-dispatch';
import type { StalledWorkDispatch } from '@/executors';
import { applyWorkOperations } from '@/tree';
import type { WorkItem, WorkStore } from '@/types';

function item(
  status: WorkItem['status'] = 'in_progress',
  assignee: WorkItem['assignee'] = {
    kind: 'extension',
    extKind: 'fixture.executor',
    params: { role: 'writer', options: { locale: 'zh-CN', strict: true } },
  },
): WorkItem {
  return {
    id: 'w1',
    title: 'fixture',
    status,
    scope: 'session',
    assignee,
    origin: { kind: 'model' },
  } as WorkItem;
}

function stalled(
  dispatched = item(),
  probeRunning: (() => boolean) | undefined = () => false,
): StalledWorkDispatch {
  return {
    kind: 'start-failed',
    workId: dispatched.id,
    assignee: 'fixture.executor',
    message: '执行体拒绝启动',
    item: dispatched,
    ...(probeRunning === undefined ? {} : { probeRunning }),
  };
}

function storeFor(current: readonly WorkItem[], apply: WorkStore['apply']): WorkStore {
  return { load: () => Promise.resolve(current), apply };
}

describe('停摆工作项的安全回滚', () => {
  it('权威项仍是本次派发的进行中项时写入 failed 并保留启动失败原因', async () => {
    let current = item();
    const store = storeFor([current], (operations) => {
      const operation = operations[0];
      if (operation?.kind === 'update') {
        current = { ...current, ...operation } as WorkItem;
      }
      return Promise.resolve({ ok: true, items: [current], changed: [current.id] });
    });

    const result = await rollbackStalledWorkDispatch(store, stalled());

    expect(result).toEqual({ kind: 'settled' });
    expect(current).toMatchObject({ status: 'failed', terminalReason: '执行体拒绝启动' });
  });

  it('执行体报告仍在运行时不读取或改写存储', async () => {
    const store: WorkStore = {
      load: () => {
        throw new Error('running guard 后不应读取');
      },
      apply: () => {
        throw new Error('running guard 后不应写入');
      },
    };

    await expect(
      rollbackStalledWorkDispatch(
        store,
        stalled(item(), () => true),
      ),
    ).resolves.toEqual({
      kind: 'skipped',
      code: 'running',
    });
  });

  it('启动失败却没有运行探针时按 unknown 保守跳过', async () => {
    const apply = vi.fn<WorkStore['apply']>();

    const result = await rollbackStalledWorkDispatch(storeFor([item()], apply), {
      kind: 'start-failed',
      workId: 'w1',
      assignee: 'fixture.executor',
      message: '执行体拒绝启动',
      item: item(),
    });

    expect(result).toEqual({ kind: 'skipped', code: 'unknown' });
    expect(apply).not.toHaveBeenCalled();
  });

  it('临写前二次探测发现执行活动时不落失败终态', async () => {
    const states = [false, true];
    const apply = vi.fn<WorkStore['apply']>();

    const result = await rollbackStalledWorkDispatch(
      storeFor([item()], apply),
      stalled(item(), () => states.shift() ?? true),
    );

    expect(result).toEqual({ kind: 'skipped', code: 'running' });
    expect(apply).not.toHaveBeenCalled();
  });

  it.each([
    ['缺项', []],
    ['已终结', [item('cancelled')]],
    [
      '已改派',
      [
        item('in_progress', {
          kind: 'extension',
          extKind: 'fixture.executor',
          params: { role: 'reviewer' },
        }),
      ],
    ],
  ])('%s 时条件写拒绝且不覆盖权威状态', async (_name, current) => {
    const apply = vi.fn<WorkStore['apply']>((operations) =>
      Promise.resolve(applyWorkOperations(current, operations)),
    );

    const result = await rollbackStalledWorkDispatch(storeFor(current, apply), stalled());

    expect(result).toEqual({ kind: 'skipped', code: 'changed' });
    expect(apply).toHaveBeenCalledOnce();
  });

  it('assignee 对象键序不同仍视为同一次派发', async () => {
    const dispatched = item();
    const reordered = item('in_progress', {
      params: { options: { strict: true, locale: 'zh-CN' }, role: 'writer' },
      extKind: 'fixture.executor',
      kind: 'extension',
    });
    const apply = vi.fn<WorkStore['apply']>().mockResolvedValue({
      ok: true,
      items: [reordered],
      changed: ['w1'],
    });

    const result = await rollbackStalledWorkDispatch(
      storeFor([reordered], apply),
      stalled(dispatched),
    );

    expect(result).toEqual({ kind: 'settled' });
    expect(apply).toHaveBeenCalledWith([
      {
        kind: 'update',
        id: 'w1',
        status: 'failed',
        terminalReason: '执行体拒绝启动',
        ifStatus: 'in_progress',
        ifAssignee: dispatched.assignee,
        ifLifecycleId: null,
        ifAttempt: null,
      },
    ]);
  });

  it('assignee 无法安全比较时保守跳过', async () => {
    const dispatched = item();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const current = item('in_progress', cyclic as WorkItem['assignee']);
    const apply = vi.fn<WorkStore['apply']>((operations) =>
      Promise.resolve(applyWorkOperations([current], operations)),
    );

    const result = await rollbackStalledWorkDispatch(
      storeFor([current], apply),
      stalled(dispatched),
    );

    expect(result).toEqual({ kind: 'skipped', code: 'changed' });
    expect(apply).toHaveBeenCalledOnce();
  });

  it('条件写进入临界区前发生并发改派时不覆盖新负责人', async () => {
    let current = item();
    let entered!: () => void;
    let release!: () => void;
    const applying = new Promise<void>((resolve) => (entered = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const store: WorkStore = {
      load: async () => [current],
      apply: async (operations) => {
        entered();
        await gate;
        const result = applyWorkOperations([current], operations);
        if (result.ok) {
          current = result.items[0]!;
        }
        return result;
      },
    };

    const rollback = rollbackStalledWorkDispatch(store, stalled());
    await applying;
    current = item('in_progress', {
      kind: 'extension',
      extKind: 'fixture.executor',
      params: { role: 'reviewer' },
    });
    release();

    await expect(rollback).resolves.toEqual({ kind: 'skipped', code: 'changed' });
    expect(current).toMatchObject({
      status: 'in_progress',
      assignee: { params: { role: 'reviewer' } },
    });
  });

  it('旧生命周期启动失败后同一负责人已由新生命周期接管时不回滚新运行', async () => {
    const original = { ...item(), lifecycleId: 'lifecycle-old' };
    let current: WorkItem = original;
    let entered!: () => void;
    let release!: () => void;
    const applying = new Promise<void>((resolve) => (entered = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const store: WorkStore = {
      load: async () => [current],
      apply: async (operations) => {
        entered();
        await gate;
        const result = applyWorkOperations([current], operations);
        if (result.ok) {
          current = result.items[0]!;
        }
        return result;
      },
    };

    const rollback = rollbackStalledWorkDispatch(store, stalled(original));
    await applying;
    current = { ...original, lifecycleId: 'lifecycle-new' };
    release();

    await expect(rollback).resolves.toEqual({ kind: 'skipped', code: 'changed' });
    expect(current).toMatchObject({ status: 'in_progress', lifecycleId: 'lifecycle-new' });
  });

  it('旧尝试未记生命周期而新运行已补记时也不覆盖', async () => {
    const original = item();
    let current: WorkItem = original;
    let entered!: () => void;
    let release!: () => void;
    const applying = new Promise<void>((resolve) => (entered = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const store: WorkStore = {
      load: async () => [current],
      apply: async (operations) => {
        entered();
        await gate;
        const result = applyWorkOperations([current], operations);
        if (result.ok) {
          current = result.items[0]!;
        }
        return result;
      },
    };

    const rollback = rollbackStalledWorkDispatch(store, stalled(original));
    await applying;
    current = { ...original, lifecycleId: 'lifecycle-new' };
    release();

    await expect(rollback).resolves.toEqual({ kind: 'skipped', code: 'changed' });
    expect(current).toMatchObject({ status: 'in_progress', lifecycleId: 'lifecycle-new' });
  });

  it('同 lifecycle 且同负责人的新 attempt 已接管时不回滚', async () => {
    const original = { ...item(), lifecycleId: 'same-life', attempt: 1 };
    const current = { ...original, attempt: 2 };
    const apply = vi.fn<WorkStore['apply']>((operations) =>
      Promise.resolve(applyWorkOperations([current], operations)),
    );

    const result = await rollbackStalledWorkDispatch(storeFor([current], apply), stalled(original));

    expect(result).toEqual({ kind: 'skipped', code: 'changed' });
    expect(apply).toHaveBeenCalledOnce();
  });

  it('store 拒绝或抛错时返回 rejected，不谎报已写入失败终态', async () => {
    const rejected = await rollbackStalledWorkDispatch(
      storeFor([item()], () =>
        Promise.resolve({ ok: false, code: 'illegal-transition', message: '状态已变化' }),
      ),
      stalled(),
    );
    const withoutSplitRead = await rollbackStalledWorkDispatch(
      {
        load: () => Promise.reject(new Error('条件写前不应分离读取')),
        apply: () =>
          Promise.resolve({ ok: false, code: 'illegal-transition', message: '权威写入拒绝' }),
      },
      stalled(),
    );
    const applyFailed = await rollbackStalledWorkDispatch(
      storeFor([item()], () => Promise.reject(new Error('写入失败'))),
      stalled(),
    );

    expect(rejected).toEqual({ kind: 'rejected', message: '状态已变化' });
    expect(withoutSplitRead).toEqual({ kind: 'rejected', message: '权威写入拒绝' });
    expect(applyFailed).toEqual({ kind: 'rejected', message: '写入失败' });
  });
});
