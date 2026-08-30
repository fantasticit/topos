import { describe, expect, it, vi } from 'vitest';
import { createSummonController } from '@/ui/summon-controller.js';

const owner = '@topos/plugin-subagent';
const scope = { workspaceId: 'w', sessionId: 's' };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('选择控制器刷新与写入交错', () => {
  it('卸载期间会话准备晚到不能继续选择或填充草稿', async () => {
    const ready = deferred<typeof scope>();
    const call = vi.fn();
    const compose = vi.fn();
    const controller = createSummonController(owner, 'expert', {
      control: { call },
      sessions: { ensure: () => ready.promise },
      navigation: { compose, openSettings: () => undefined, openRoute: () => undefined },
    });
    controller.setScope('w', 's');
    const pending = controller.select({ kind: 'expert', id: 'one' }, 'prompt');
    await Promise.resolve();
    controller.dispose();
    ready.resolve(scope);
    await pending;
    expect(call).not.toHaveBeenCalled();
    expect(compose).not.toHaveBeenCalled();
  });
  it('会话准备阶段已切换目标时不能把旧点击写进新会话', async () => {
    const ready = deferred<{ workspaceId: string; sessionId: string }>();
    const call = vi.fn();
    const controller = createSummonController(owner, 'expert', {
      control: { call },
      sessions: { ensure: () => ready.promise },
    });
    controller.setScope('w', 's');
    const pending = controller.select({ kind: 'expert', id: 'one' });
    await Promise.resolve();
    controller.setScope('w', 'other');
    ready.resolve({ workspaceId: 'w', sessionId: 'other' });
    await expect(pending).rejects.toThrow();
    expect(call).not.toHaveBeenCalled();
  });
  it('写入在途时不发当前选择读取，也不把旧值盖回去', async () => {
    const write = deferred<unknown>();
    const call = vi.fn(async (method: string) =>
      method.endsWith('.select') ? write.promise : { summoned: null },
    );
    const controller = createSummonController(owner, 'expert', {
      control: { call },
      sessions: { ensure: async () => scope },
    });
    controller.setScope('w', 's');
    const pending = controller.select({ kind: 'expert', id: 'one' });
    await Promise.resolve();
    await controller.refreshCurrent();
    expect(call.mock.calls.some(([method]) => method.endsWith('.current'))).toBe(false);
    write.resolve({});
    await pending;
    expect(controller.snapshot().summoned?.id).toBe('one');
  });

  it('写入前发出的读取即使晚到也不能覆盖新选择', async () => {
    const read = deferred<unknown>();
    const controller = createSummonController(owner, 'expert', {
      control: { call: async (method) => (method.endsWith('.current') ? read.promise : {}) },
      sessions: { ensure: async () => scope },
    });
    controller.setScope('w', 's');
    const pending = controller.refreshCurrent();
    await controller.select({ kind: 'expert', id: 'one' });
    read.resolve({ summoned: null });
    await pending;
    expect(controller.snapshot().summoned?.id).toBe('one');
  });

  it('连续选择按请求顺序写入，不让较慢的旧操作最后覆盖宿主', async () => {
    const first = deferred<unknown>();
    const call = vi.fn(async (_method: string, params?: Record<string, unknown>) =>
      params?.id === 'one' ? first.promise : {},
    );
    const controller = createSummonController(owner, 'expert', {
      control: { call },
      sessions: { ensure: async () => scope },
    });
    controller.setScope('w', 's');
    const one = controller.select({ kind: 'expert', id: 'one' });
    const two = controller.select({ kind: 'expert', id: 'two' });
    await Promise.resolve();
    await Promise.resolve();
    expect(call.mock.calls.some(([, params]) => params?.id === 'two')).toBe(false);
    first.resolve({});
    await Promise.all([one, two]);
    expect(call.mock.calls.map(([, params]) => params?.id)).toEqual(['one', 'two']);
    expect(controller.snapshot().summoned?.id).toBe('two');
  });

  it('切换到另一会话后迟到选择不污染新作用域', async () => {
    const write = deferred<unknown>();
    const controller = createSummonController(owner, 'expert', {
      control: { call: async () => write.promise },
      sessions: { ensure: async () => scope },
    });
    controller.setScope('w', 's');
    const pending = controller.select({ kind: 'expert', id: 'one' });
    await Promise.resolve();
    controller.setScope('w', 'other');
    write.resolve({});
    await pending;
    expect(controller.snapshot().summoned).toBeNull();
  });

  it('失败只尝试一次，后续刷新仍能读取宿主事实', async () => {
    const call = vi.fn(async (method: string) => {
      if (method.endsWith('.select')) {
        throw new Error('denied');
      }
      return { summoned: { kind: 'expert', id: 'old' } };
    });
    const controller = createSummonController(owner, 'expert', {
      control: { call },
      sessions: { ensure: async () => scope },
    });
    controller.setScope('w', 's');
    await expect(controller.select({ kind: 'expert', id: 'one' })).rejects.toThrow('denied');
    await controller.refreshCurrent();
    expect(call.mock.calls.filter(([method]) => method.endsWith('.select'))).toHaveLength(1);
    expect(controller.snapshot().summoned?.id).toBe('old');
  });
});
