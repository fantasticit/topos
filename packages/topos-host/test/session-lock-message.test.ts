/**
 * **被占用时抛给用户的那句话，不许含内部标识。**
 *
 * `SESSION_LOCKED` 的原话是宿主写的，而它**逐字显示在用户面前**：桌面端的
 * `SubmitError.tsx` 把宿主原话原样摆在提示的第二行（`submitErrorRaw`），注释还写着
 * "宿主原话（含 pid）留着——它是排障时唯一的线索"。于是这句话既是排障线索，也是产品文案，
 * 两条都得守。
 *
 * 它此前写的是「会话 s1 正被 **desktop-host** pid=4321 占用」。两个毛病：
 *
 *  1. `desktop-host` 是代码里的键，不是产品词汇（`rules/user-facing-copy.md` 禁令一）；
 *  2. **daemon 化之后它还是句假话**——握着锁的不再是"桌面端的 sidecar"，
 *     而是一个后台服务（`topos-automation` design §2.2 与退役清单 §十）。
 *
 * ## 断言的是结构，不是文案
 *
 * `rules/user-facing-copy.md` 明写「不许用断言文案来守它」：那种用例会把一次正常的
 * 措辞改进变成一片红。所以这里守三件**结构性**的事：机器可读的那条通道还在
 * （界面靠 `code` 决定摆不摆接管入口，不靠匹配中文）、话里没有内部标识、
 * 以及排障要的那个进程号没被顺手删掉。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { HostError } from '@/errors.js';
import { ToposHost } from '@/host.js';
import { acquireLock } from '@/session-lock.js';

const dirs: string[] = [];
const hosts: ToposHost[] = [];

afterEach(async () => {
  for (const one of hosts.splice(0)) {
    one.dispose();
  }
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

/**
 * 一份真的 `DocStore`。**只能从组合根拿**——本地实现刻意不从 `@topos/core` 转出
 * （`composition/storage.ts`：能拿到它就能在组合根之外造接缝）。
 */
async function tempDocs() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-lock-msg-'));
  dirs.push(home);
  const host = new ToposHost({ home, homedir: home, env: {} });
  hosts.push(host);
  return host.process.docs;
}

/** 造一次真实的冲突：锁归**本测试进程**（因此存活性判定必然说"活着"），来者是另一个 pid。 */
async function conflict(): Promise<HostError> {
  const docs = await tempDocs();
  await acquireLock(docs, 's1', process.pid, { holder: 'holder-a' });
  try {
    await acquireLock(docs, 's1', process.pid + 1, { holder: 'holder-b' });
  } catch (error: unknown) {
    if (error instanceof HostError) {
      return error;
    }
    throw error;
  }
  throw new Error('第二次取锁竟然成功了——互斥没起作用');
}

describe('会话被另一个进程占用时给用户的那句话', () => {
  it('机器可读的那条通道原样保留——界面靠 `code` 摆接管入口', async () => {
    const error = await conflict();

    expect(error.code).toBe('SESSION_LOCKED');
    expect(error.rpcCode).toBe(-32002);
  });

  it('话里没有内部标识', async () => {
    const error = await conflict();

    /*
     * 三个都是代码里的键，一个都不许出现在用户读得到的字符串里：
     * `desktop-host` 是从前硬编码的那个 owner，`holder` 是锁记录上的字段名，
     * `pid=` 是把字段名直接抛给用户的写法。
     */
    expect(error.message).not.toContain('desktop-host');
    expect(error.message).not.toContain('holder');
    expect(error.message).not.toContain('pid=');
  });

  it('排障要的那个进程号还在——它是事后唯一能对上号的东西', async () => {
    const error = await conflict();

    expect(error.message).toContain(String(process.pid));
  });
});
