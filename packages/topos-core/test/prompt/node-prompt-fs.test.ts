import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CORE_ORIGIN, createPromptSource } from '@/prompt';
import { createNodePromptFileSystem, createNodePromptWatcher } from '@/node/prompt-fs';

import { captureAsyncError, writeUntilObserved } from './support';

const IDENTITY = '---\nid: identity\norder: 0\n---\n你是一个通用 agent。\n';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-prompt-fs-'));
  await writeFile(path.join(root, '00-identity.md'), IDENTITY, 'utf8');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('Node 提示词文件端口', () => {
  it('列出的是完整路径，且只含文件——调用方不必自己拼路径', async () => {
    await mkdir(path.join(root, 'nested'));
    const fs = createNodePromptFileSystem();

    expect(await fs.list(root)).toEqual([path.join(root, '00-identity.md')]);
  });

  it('读回的正文与写进去的逐字一致', async () => {
    const fs = createNodePromptFileSystem();

    expect(await fs.read(path.join(root, '00-identity.md'))).toBe(IDENTITY);
  });

  it('文件读不出来时抛错，不退化成空正文', async () => {
    const fs = createNodePromptFileSystem();
    const error = await captureAsyncError(() => fs.read(path.join(root, 'nope.md')));

    expect((error as NodeJS.ErrnoException).code).toBe('ENOENT');
  });

  it('目录不存在时抛错，不返回空数组——静默少一节提示词比报错危险得多', async () => {
    const fs = createNodePromptFileSystem();
    const error = await captureAsyncError(() => fs.list(path.join(root, 'missing')));

    expect(error).toBeInstanceOf(Error);
    expect((error as NodeJS.ErrnoException).code).toBe('ENOENT');
  });

  it('接上真实目录即可装配出提示词', async () => {
    const source = createPromptSource({
      fs: createNodePromptFileSystem(),
      dirs: [{ dir: root, origin: CORE_ORIGIN }],
    });

    expect((await source.assemble()).text).toBe('你是一个通用 agent。');
  });
});

describe('Node 提示词监听端口', () => {
  it('文件改动触发回调，撤销之后不再触发', async () => {
    const watcher = createNodePromptWatcher();
    const seen: string[] = [];
    const dispose = watcher.watch(root, (changed) => seen.push(changed));

    try {
      // 反复写：`fs.watch()` 返回并不代表已经开始监听（理由见 support.ts），
      // 只写一次就是把用例押在一个可能从未产生的通知上。
      await writeUntilObserved(
        () => writeFile(path.join(root, '00-identity.md'), `${IDENTITY}追加一行。\n`, 'utf8'),
        () => seen.length > 0,
      );
    } finally {
      // 先让在途通知落定再撤销：否则"撤销之后新增的事件"里会混进撤销**之前**那次写入的
      // 通知，用例会误判成 dispose 没生效。
      await new Promise((resolve) => setTimeout(resolve, 200));
      dispose();
    }

    const afterDispose = seen.length;
    await writeFile(path.join(root, '90-language.md'), IDENTITY, 'utf8');
    await new Promise((resolve) => setTimeout(resolve, 200));

    // 此刻监听**确已装载**（上面刚收到过通知），所以这里的"没有新增"是真结论，
    // 而不是又一次装载窗口造成的假象。
    expect(seen.length).toBe(afterDispose);
    expect(dispose.disposed).toBe(true);
  });

  it('接上真实监听后改 md，下一次装配拿到的是新正文', async () => {
    const source = createPromptSource({
      fs: createNodePromptFileSystem(),
      dirs: [{ dir: root, origin: CORE_ORIGIN }],
      watcher: createNodePromptWatcher(),
    });

    try {
      const before = await source.assemble();
      await writeUntilObserved(
        () =>
          writeFile(
            path.join(root, '00-identity.md'),
            '---\nid: identity\norder: 0\n---\n改过的身份。\n',
            'utf8',
          ),
        async () => (await source.assemble()).text === '改过的身份。',
      );

      expect(before.text).toBe('你是一个通用 agent。');
      expect((await source.assemble()).text).toBe('改过的身份。');
    } finally {
      source.dispose();
    }
  });
});
