import { execFile } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, symlink, unlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { afterEach, expect, it } from 'vitest';

import { createLocalDocStore } from '@/store/index.js';
import { canonicalDocIdentity, comparableDocIdentity } from '@/store/local/doc-exclusive.js';

const opened: string[] = [];
const links: string[] = [];
const execFileAsync = promisify(execFile);

afterEach(async () => {
  await Promise.all(links.splice(0).map((link) => unlink(link)));
  await Promise.all(opened.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let release = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, resolve: release };
}

it('真实目录与路径别名对同一文档共用一把锁', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-doc-alias-'));
  const alias = `${root}-alias`;
  opened.push(root);
  await symlink(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  links.push(alias);
  const identities = await Promise.all([
    canonicalDocIdentity(root, path.join(root, 'config.json')),
    canonicalDocIdentity(alias, path.join(alias, 'config.json')),
  ]);
  expect(identities[0]).toBe(identities[1]);
  const direct = createLocalDocStore({ root });
  const linked = createLocalDocStore({ root: alias });
  const entered = deferred();
  const release = deferred();
  const first = direct.runExclusive?.('config.json', async () => {
    entered.resolve();
    await release.promise;
  });
  await entered.promise;
  let secondEntered = false;
  const second = linked.runExclusive?.('config.json', async () => {
    secondEntered = true;
  });

  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(secondEntered).toBe(false);
  release.resolve();
  await Promise.all([first, second]);
  expect(secondEntered).toBe(true);
});

it('macOS 的比较键忽略大小写，但真实锁目录仍保留磁盘路径大小写', async () => {
  /*
   * `mkdtemp` 之后必须再 `realpath`——**macOS 的 tmpdir 自身是软链**
   * （`/var` → `/private/var`）。`canonicalDocIdentity` 内部解析真实路径，于是它返回
   * `/private/var/...` 而这里的 `root` 还是 `/var/...`，下面那句 `dirname === root`
   * 便恒假。同一条纪律与理由已经写在 `test/tools/support.ts` 的 `makeFixture` 上。
   *
   * 这一条与本次改动无关：它在 `main` 上就是红的，只是挡住了 pre-push 的门禁。
   */
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'topos-doc-case-')));
  opened.push(root);

  const identities = await Promise.all([
    canonicalDocIdentity(root, path.join(root, 'Config.JSON')),
    canonicalDocIdentity(root, path.join(root, 'config.json')),
  ]);

  expect(path.dirname(identities[0]!)).toBe(root);
  /*
   * **标题承诺的"保留磁盘路径大小写"，判据在这一行，不在上一行。**
   *
   * 上一行对"实现里把整个身份 `toLowerCase()` 了"这个变异的区分力取决于随机数：
   * `mkdtemp` 的六位后缀取自 62 个字符（含 26 个大写），全落在小写与数字上的概率
   * 约 3.6%——也就是说约每 28 次运行里有一次杀不死它。文件名那一格是用例自己写死
   * 的（`Config.JSON`），与随机后缀无关，因此它才是确定性的那道判据。
   */
  expect(path.basename(identities[0]!)).toBe('Config.JSON');
  expect(comparableDocIdentity(identities[0]!, 'darwin')).toBe(
    comparableDocIdentity(identities[1]!, 'darwin'),
  );
});

it('两个 Node 进程对同一份本地文档不能同时进入写临界区', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-doc-exclusive-'));
  opened.push(root);
  const log = path.join(root, 'order.log');
  const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
  const moduleUrl = new URL('../../src/store/local/doc-store.ts', import.meta.url).href;
  const script = `
    import { appendFile } from 'node:fs/promises';
    import { createLocalDocStore } from ${JSON.stringify(moduleUrl)};
    const root = process.env.TOPOS_TEST_ROOT;
    const log = process.env.TOPOS_TEST_LOG;
    const label = process.env.TOPOS_TEST_LABEL;
    const docs = createLocalDocStore({ root });
    void (async () => {
      await docs.runExclusive('config.json', async () => {
        await appendFile(log, label + ':enter\\n');
        await new Promise((resolve) => setTimeout(resolve, 100));
        await appendFile(log, label + ':exit\\n');
      });
    })();
  `;

  await Promise.all(
    ['first', 'second'].map((label) =>
      execFileAsync(process.execPath, [tsxCli, '--eval', script], {
        env: {
          ...process.env,
          TOPOS_TEST_ROOT: root,
          TOPOS_TEST_LOG: log,
          TOPOS_TEST_LABEL: label,
        },
      }),
    ),
  );

  const order = (await readFile(log, 'utf8')).trim().split('\n');
  expect(order[0]?.split(':')[0]).toBe(order[1]?.split(':')[0]);
  expect(order[2]?.split(':')[0]).toBe(order[3]?.split(':')[0]);
  expect(order[0]?.split(':')[0]).not.toBe(order[2]?.split(':')[0]);
});
