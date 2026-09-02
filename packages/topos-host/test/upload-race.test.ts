/**
 * **挑名字与真正落盘之间那一拍。**
 *
 * `reserveUploadPath` 先问「这个名字被占了没有」（`occupied` → `lstatSync`），再由
 * `writeFile` / `copyFile` 落盘。两步之间有一拍空隙，而 `uploads/` 是模型写得进的
 * 目录——那一拍里被塞进一条软链，落盘就会顺着它写到工作区外面去。
 *
 * ## 为什么这条测得出来，而且不必 mock 写入侧
 *
 * 先前本仓一度写着"这一拍要走到就得真造一次竞态，没有确定性用例"。**那句话是错的。**
 * 竞态的两端不必都真实：把**检查**那一侧变成触发器就够了——让 `lstatSync` 第一次被
 * 问到时回「空着」，并在**同一次调用里**把那条软链摆到盘上。对被测代码而言，这与
 * 「检查通过之后、写之前，攻击者塞进来一条链接」逐字等价，而且它是确定性的。
 *
 * **写入那一侧全程是真的**（`writeFile` / `copyFile` 都没被替换），断言也是安全断言
 * ——工作区外那个位置一个字节都没被写过。因此这两条钉的是真实的 `O_EXCL` 行为，
 * 不是一个假的。
 *
 * ## 单独一份文件
 *
 * 这里要 `vi.mock('node:fs')`，而 `workspace-upload.test.ts` 自己大量用真 `fs` 建
 * 现场。混在一起的话，那边每一条都得提防这里的替身。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PathResolver } from '@topos/core';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, lstatSync: vi.fn(actual.lstatSync) };
});

const { lstatSync, readlinkSync, realpathSync } = await import('node:fs');
const { saveUploadTo, copyUploadTo } = await import('@/uploads.js');

/**
 * 与 `createNodePathResolver()` 逐字相同的两个系统调用。
 *
 * **不从 `@topos/core/node` 引**：`./node` 不在 core 的 `exports` 里，为一条用例把它
 * 转出去等于为了测试拓宽公共面。这里要的只是**真实的 realpath 语义**——上面那个
 * `vi.mock` 只替了 `lstatSync`，这两个都是真的，因此软链照样按内核看到的样子解析。
 *
 * 生产装配走的是 `host.process.pathResolver`（组合根给的那一个），那条线由
 * `workspace-upload.test.ts` 经真 `ToposHost` 覆盖。
 */
const resolver: PathResolver = {
  realpath: (target) => realpathSync.native(target),
  readlink: (target) => readlinkSync(target),
};
const homes: string[] = [];

function freshWorkspace(): { home: string; root: string; uploads: string } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-upload-race-'));
  homes.push(home);
  const root = path.join(home, 'ws');
  fs.mkdirSync(root, { recursive: true });
  return { home, root, uploads: path.join(root, 'uploads') };
}

afterEach(() => {
  vi.mocked(lstatSync).mockReset();
  while (homes.length > 0) {
    const home = homes.pop();
    if (home !== undefined) {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }
});

/**
 * 「这个名字空着」——**并在回答的同一瞬间**把那条链接摆进去。
 *
 * 这就是那一拍：判据看到的是空的，落盘面对的是一条链接。
 */
function plantAfterCheck(link: string, target: string): void {
  vi.mocked(lstatSync).mockImplementation((() => {
    fs.mkdirSync(path.dirname(link), { recursive: true });
    try {
      fs.symlinkSync(target, link);
    } catch {
      /* 已经摆过了，保持原样 */
    }
    return undefined;
  }) as unknown as typeof lstatSync);
}

describe('挑名字与落盘之间那一拍', () => {
  it('base64 那条：那一拍里被塞进一条链接，也写不出去', async () => {
    const { home, root, uploads } = freshWorkspace();
    const outside = path.join(home, '被写到外面去了.pdf');
    plantAfterCheck(path.join(uploads, '报告.pdf'), outside);

    await expect(
      saveUploadTo(root, '报告.pdf', Buffer.from('正文').toString('base64'), resolver),
    ).rejects.toThrow();

    expect(fs.existsSync(outside)).toBe(false);
  });

  it('走路径那条：同一拍，同样写不出去', async () => {
    const { home, root, uploads } = freshWorkspace();
    const outside = path.join(home, '被写到外面去了2.pdf');
    const source = path.join(home, '报告.pdf');
    fs.writeFileSync(source, '正文', 'utf8');
    plantAfterCheck(path.join(uploads, '报告.pdf'), outside);

    await expect(copyUploadTo(root, source, resolver)).rejects.toThrow();

    expect(fs.existsSync(outside)).toBe(false);
  });
});
