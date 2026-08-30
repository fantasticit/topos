import { describe, expect, it, vi } from 'vitest';
import { connectUiModules, type UiModule } from '@/index.js';

describe('插件非视觉连接生命周期', () => {
  it('一个连接失败不影响其他插件，卸载逆序释放且重复释放无效', async () => {
    const calls: string[] = [];
    const errors = vi.fn();
    const modules: UiModule[] = [
      {
        owner: 'a',
        activateUi: () => undefined,
        connect: () => () => {
          calls.push('a');
        },
      },
      {
        owner: 'broken',
        activateUi: () => undefined,
        connect: () => {
          throw new Error('failed');
        },
      },
      {
        owner: 'b',
        activateUi: () => undefined,
        connect: () => () => {
          calls.push('b');
          throw new Error('cleanup');
        },
      },
    ];
    const dispose = connectUiModules(modules, () => ({}), errors);
    await Promise.resolve();
    dispose();
    dispose();
    expect(calls).toEqual(['b', 'a']);
    expect(errors.mock.calls.map(([owner]) => owner)).toEqual(['broken', 'b']);
  });
  it('连接尚未完成就卸载，迟到资源仍立即释放', async () => {
    let finish!: (dispose: () => void) => void;
    const closed = vi.fn();
    const dispose = connectUiModules(
      [
        {
          owner: 'a',
          activateUi: () => undefined,
          connect: () =>
            new Promise((resolve) => {
              finish = resolve;
            }),
        },
      ],
      () => ({}),
      () => undefined,
    );
    dispose();
    finish(closed);
    await Promise.resolve();
    expect(closed).toHaveBeenCalledTimes(1);
  });
});
