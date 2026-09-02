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
/**
 * 判定**问到最后那一段**时触发。
 *
 * `resolveWithinWorkspace` 是逐段 realpath 的：先根、再 `uploads`、最后才是这个
 * 还不存在的文件名。**只在最后这一段上触发**，前面每一段都拿到的是真实答案——
 * 也就是「判定如实回答完了，那一拍才发生」。挂在更早的段上会让判定当场看见那条
 * 链接，用例就变成在测另一件事（实测过：那样连拆掉修复都照样绿）。
 */
let afterResolving: { readonly name: string; readonly run: () => void } | undefined;

const resolver: PathResolver = {
  realpath: (target) => {
    const hook = afterResolving;
    try {
      return realpathSync.native(target);
    } finally {
      if (hook !== undefined && path.basename(target) === hook.name) {
        hook.run();
      }
    }
  },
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
  afterResolving = undefined;
  while (homes.length > 0) {
    const home = homes.pop();
    if (home !== undefined) {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }
});

/**
 * 「这个名字空着」——**并在回答的同一瞬间**把 `plant` 那件东西摆到盘上。
 *
 * 这就是那一拍：判据看到的是空的，落盘面对的是已经被占住的落点。
 */
function plantAfterCheck(at: string, plant: () => void): void {
  vi.mocked(lstatSync).mockImplementation((() => {
    fs.mkdirSync(path.dirname(at), { recursive: true });
    try {
      plant();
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
    const at = path.join(uploads, '报告.pdf');
    plantAfterCheck(at, () => {
      fs.symlinkSync(outside, at);
    });

    await expect(
      saveUploadTo(root, '报告.pdf', Buffer.from('正文').toString('base64'), resolver),
    ).rejects.toThrow();

    expect(fs.existsSync(outside)).toBe(false);
  });

  /**
   * **那一拍里冒出来的是一份已有的普通文件时，不许静默覆盖。**
   *
   * 这一条与上面两条守的不是同一件事，落点也不在工作区外——它就在 `uploads/` 里。
   * 因此 containment 判定对它**一概放行**（它确实在工作区内），拦得住的只有
   * `'wx'` / `COPYFILE_EXCL` 那个 `O_EXCL`。
   *
   * 而「不覆盖」是 `freshUploadName` 头上那条契约的全部内容，理由写在那儿：
   * **覆盖掉的可能正是模型这一轮正在读的东西**。竞态下守住它的只有这一格，
   * 所以断言落在「那份旧内容还在不在」上——这才是有区分力的那一层。
   */
  it('base64 那条：那一拍里冒出来一份普通文件，不覆盖它', async () => {
    const { root, uploads } = freshWorkspace();
    const at = path.join(uploads, '报告.pdf');
    plantAfterCheck(at, () => {
      fs.writeFileSync(at, '模型这一轮正在读的东西', { encoding: 'utf8', flag: 'wx' });
    });

    await expect(
      saveUploadTo(root, '报告.pdf', Buffer.from('新内容').toString('base64'), resolver),
    ).rejects.toThrow();

    expect(fs.readFileSync(at, 'utf8')).toBe('模型这一轮正在读的东西');
  });

  it('走路径那条：同一拍，同样不覆盖', async () => {
    const { home, root, uploads } = freshWorkspace();
    const source = path.join(home, '报告.pdf');
    fs.writeFileSync(source, '新内容', 'utf8');
    const at = path.join(uploads, '报告.pdf');
    plantAfterCheck(at, () => {
      fs.writeFileSync(at, '模型这一轮正在读的东西', { encoding: 'utf8', flag: 'wx' });
    });

    await expect(copyUploadTo(root, source, resolver)).rejects.toThrow();

    expect(fs.readFileSync(at, 'utf8')).toBe('模型这一轮正在读的东西');
  });

  it('走路径那条：同一拍，同样写不出去', async () => {
    const { home, root, uploads } = freshWorkspace();
    const outside = path.join(home, '被写到外面去了2.pdf');
    const source = path.join(home, '报告.pdf');
    fs.writeFileSync(source, '正文', 'utf8');
    const at = path.join(uploads, '报告.pdf');
    plantAfterCheck(at, () => {
      fs.symlinkSync(outside, at);
    });

    await expect(copyUploadTo(root, source, resolver)).rejects.toThrow();

    expect(fs.existsSync(outside)).toBe(false);
  });
});

/**
 * **containment 判定自己的那一拍。**
 *
 * `insideWorkspace` 判完之后、`open` 之前，`uploads` 这一段还能被换掉。判定这次
 * **如实回答**（realpath 是真的、答案也是对的）——那一拍紧跟在回答之后发生，
 * 手法与上面那组逐字同构，只是触发器从 `lstatSync` 换成了 `realpath`。
 *
 * 这一条钉的是「**用判定解析出来的那条真实路径落盘**」：拿词法路径去 `open` 等于
 * 让内核重新解析一遍 `uploads`，判定说的话当场作废。两个 `O_EXCL` 在这里帮不上忙
 * ——最后一段是个全新名字，创建理所当然成功。
 */
describe('判定与落盘之间那一拍', () => {
  function swapUploadsToSymlink(root: string, outsideDir: string): () => void {
    const uploads = path.join(root, 'uploads');
    return () => {
      if (fs.lstatSync(uploads, { throwIfNoEntry: false })?.isSymbolicLink() === true) {
        return;
      }
      fs.rmSync(uploads, { recursive: true, force: true });
      fs.symlinkSync(outsideDir, uploads);
    };
  }

  it('base64 那条：判定之后 uploads 被换成软链，字节也不留在工作区外', async () => {
    const { home, root } = freshWorkspace();
    const outsideDir = path.join(home, '外面那个目录');
    fs.mkdirSync(outsideDir, { recursive: true });
    afterResolving = { name: 'authorized_keys', run: swapUploadsToSymlink(root, outsideDir) };

    await expect(
      saveUploadTo(
        root,
        'authorized_keys',
        Buffer.from('ATTACKER-KEY').toString('base64'),
        resolver,
      ),
    ).rejects.toThrow();

    expect(fs.readdirSync(outsideDir)).toEqual([]);
  });

  it('走路径那条：同一拍，同样不留在工作区外', async () => {
    const { home, root } = freshWorkspace();
    const outsideDir = path.join(home, '外面那个目录');
    fs.mkdirSync(outsideDir, { recursive: true });
    const source = path.join(home, 'authorized_keys');
    fs.writeFileSync(source, 'ATTACKER-KEY', 'utf8');
    afterResolving = { name: 'authorized_keys', run: swapUploadsToSymlink(root, outsideDir) };

    await expect(copyUploadTo(root, source, resolver)).rejects.toThrow();

    expect(fs.readdirSync(outsideDir)).toEqual([]);
  });
});
