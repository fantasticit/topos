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

  it('转发文件路径，并且重复撤销只关闭底层监听一次', () => {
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
    dispose();
    dispose();

    expect(seen).toEqual([path.join('/prompts', '00-identity.md')]);
    expect(close).toHaveBeenCalledTimes(1);
    expect(dispose.disposed).toBe(true);
  });
});
