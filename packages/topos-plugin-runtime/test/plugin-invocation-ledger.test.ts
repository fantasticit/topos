import { describe, expect, it } from 'vitest';

import {
  createPluginContributionRegistry,
  createPluginInvocationLedger,
  type OwnedPluginContribution,
  PluginInvocationError,
  pluginInvocationLedgerOf,
} from '@/index.js';

const OWNER = { id: '@fixture/ledger', version: '1.0.0', generation: 1 } as const;
const NEXT = { id: '@fixture/ledger', version: '1.0.0', generation: 2 } as const;

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function activeRecord(
  registry: ReturnType<typeof createPluginContributionRegistry>,
  plugin: typeof OWNER | typeof NEXT = OWNER,
): OwnedPluginContribution {
  registry.register(plugin, 'control', 'fixture.call', { methods: ['fixture.call'] });
  return registry.list('control').find((record) => record.plugin === plugin)!;
}

function codeOf(error: unknown): string | undefined {
  return error instanceof PluginInvocationError ? error.code : undefined;
}

describe('插件调用在途账本', () => {
  it('排空时中止本代在途调用，并等它结束后才判定排空完成', async () => {
    const registry = createPluginContributionRegistry();
    const record = activeRecord(registry);
    const ledger = createPluginInvocationLedger(registry);
    const held = deferred<string>();
    let observed: AbortSignal | undefined;
    const call = ledger.invoke(record, (signal) => {
      observed = signal;
      return held.promise;
    });
    const outcome = call.then(
      () => undefined,
      (error: unknown) => codeOf(error),
    );

    let drained = false;
    const draining = registry.drain(OWNER).then((result) => {
      drained = true;
      return result;
    });
    await Promise.resolve();
    expect(observed?.aborted).toBe(true);
    // 冲刷全部微任务：未登记 settled 的实现此时已判定排空完成。
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    expect(drained).toBe(false);

    held.resolve('late');
    await expect(draining).resolves.toMatchObject({ state: 'disabled' });
    await expect(outcome).resolves.toBe('PLUGIN_CONTROL_OUTCOME_UNKNOWN');
  });

  it('不理会中止的调用由注册表既有截止时间判为泄漏', async () => {
    const registry = createPluginContributionRegistry();
    const record = activeRecord(registry);
    const ledger = createPluginInvocationLedger(registry);
    void ledger.invoke(record, () => new Promise<never>(() => undefined)).catch(() => undefined);

    await expect(registry.drain(OWNER, { deadlineMs: 5 })).resolves.toMatchObject({
      state: 'disabled-with-leaks',
    });
  });

  it('排空开始后新调用一律拒绝，不进入插件代码', async () => {
    const registry = createPluginContributionRegistry();
    const record = activeRecord(registry);
    const ledger = createPluginInvocationLedger(registry);
    await registry.drain(OWNER);
    let entered = false;

    expect(() => ledger.begin(record)).toThrow(PluginInvocationError);
    await expect(
      ledger.invoke(record, () => {
        entered = true;
        return 'never';
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_CONTROL_UNAVAILABLE' });
    expect(entered).toBe(false);
  });

  it('中止后才失败的调用同样报告结果未知，并保留原始错误', async () => {
    const registry = createPluginContributionRegistry();
    const record = activeRecord(registry);
    const ledger = createPluginInvocationLedger(registry);
    const original = new Error('handler-failed');
    const call = ledger.invoke(
      record,
      (signal) =>
        new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(original));
        }),
    );
    const failure = call.then(
      () => undefined,
      (error: unknown) => error,
    );
    await registry.drain(OWNER);

    const error = await failure;
    expect(codeOf(error)).toBe('PLUGIN_CONTROL_OUTCOME_UNKNOWN');
    expect((error as Error).cause).toBe(original);
  });

  it('未被中止的调用原样返回结果或错误；只中止被排空的那一代', async () => {
    const registry = createPluginContributionRegistry();
    const first = activeRecord(registry);
    const second = activeRecord(registry, NEXT);
    const ledger = createPluginInvocationLedger(registry);
    const original = new Error('plain');
    await expect(ledger.invoke(first, () => 'ok')).resolves.toBe('ok');
    await expect(
      ledger.invoke(first, () => {
        throw original;
      }),
    ).rejects.toBe(original);

    const held = deferred<string>();
    let observed: AbortSignal | undefined;
    const other = ledger.invoke(second, (signal) => {
      observed = signal;
      return held.promise;
    });
    await registry.drain(OWNER);
    expect(observed?.aborted).toBe(false);
    held.resolve('still-current');
    await expect(other).resolves.toBe('still-current');
  });

  it('end 幂等；dispose 后不再接管排空', async () => {
    const registry = createPluginContributionRegistry();
    const record = activeRecord(registry);
    const ledger = createPluginInvocationLedger(registry);
    const ticket = ledger.begin(record);
    ticket.end();
    ticket.end();
    const late = ledger.begin(record);
    ledger.dispose();

    await expect(registry.drain(OWNER, { deadlineMs: 50 })).resolves.toMatchObject({
      state: 'disabled',
    });
    expect(late.signal.aborted).toBe(false);
    late.end();
  });

  it('同一注册表共享一份账本', () => {
    const registry = createPluginContributionRegistry();
    expect(pluginInvocationLedgerOf(registry)).toBe(pluginInvocationLedgerOf(registry));
    expect(pluginInvocationLedgerOf(registry)).not.toBe(
      pluginInvocationLedgerOf(createPluginContributionRegistry()),
    );
  });
});
