import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ watch: vi.fn() }));

vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  watch: native.watch,
}));

import { createNodePromptWatcher } from '@/node/prompt-fs';

describe('Node 提示词监听适配', () => {
  afterEach(() => {
    native.watch.mockReset();
  });

  it('按非持久模式监听目录，转发文件路径与无文件名事件，并且重复撤销只关闭一次', () => {
    const close = vi.fn();
    let emit: ((event: string, filename: string | null) => void) | undefined;
    native.watch.mockImplementation(
      (
        _dir: unknown,
        _options: unknown,
        listener: (event: string, filename: string | null) => void,
      ) => {
        emit = listener;
        return { close };
      },
    );
    const seen: string[] = [];
    const dispose = createNodePromptWatcher().watch('/prompts', (changed) => seen.push(changed));

    emit?.('change', '00-identity.md');
    emit?.('rename', null);
    dispose();
    dispose();

    expect(native.watch).toHaveBeenCalledWith(
      '/prompts',
      { persistent: false },
      expect.any(Function),
    );
    expect(seen).toEqual([path.join('/prompts', '00-identity.md'), '/prompts']);
    expect(close).toHaveBeenCalledTimes(1);
    expect(dispose.disposed).toBe(true);
  });
});
