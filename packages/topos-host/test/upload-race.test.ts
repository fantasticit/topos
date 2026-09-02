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

import { HostError } from '@/errors.js';

/**
 * `writeFile` 只被**当作时钟**：它照常把字节写下去，我们借它的完成时刻插入那一拍。
 * 「落盘成功之后、取身份之前」在进程里没有别的可观测点。
 */
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, writeFile: vi.fn(actual.writeFile) };
});

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, lstatSync: vi.fn(actual.lstatSync) };
});

const { lstatSync, readlinkSync, realpathSync } = await import('node:fs');
/**
 * **真的那一个 `lstatSync`，用来在每条用例之后把替身装回去。**
 *
 * `mockReset()` 会把 `vi.fn(actual.lstatSync)` 的实现一并抹掉，此后它对**所有**调用
 * 一律回 `undefined`。踩到过：生产代码在第二处也用了 `lstatSync`（`identityOf`），
 * 于是第一条用例之后的每一条都在一个"这个名字永远空着、这份文件永远不存在"的假
 * 文件系统上跑——用例红了，而被测代码是对的。
 */
const realLstatSync = (await vi.importActual<typeof import('node:fs')>('node:fs')).lstatSync;
const { writeFile: hookedWriteFile } = await import('node:fs/promises');
const realWriteFile = (await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises'))
  .writeFile;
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
  vi.mocked(lstatSync).mockImplementation(realLstatSync);
  vi.mocked(hookedWriteFile).mockImplementation(realWriteFile);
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

/** 把 `<工作区>/uploads` 换成一条指向工作区外目录的软链。两组用例共用。 */
function swapUploadsToSymlink(root: string, outsideDir: string): () => void {
  const uploads = path.join(root, 'uploads');
  return () => {
    if (realLstatSync(uploads, { throwIfNoEntry: false })?.isSymbolicLink() === true) {
      return;
    }
    fs.rmSync(uploads, { recursive: true, force: true });
    fs.symlinkSync(outsideDir, uploads);
  };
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
 * 这一条钉的是**落盘之后那次复验**（`confirmLanded`）。两个 `O_EXCL` 在这里帮不上忙
 * ——最后一段是个全新名字，创建理所当然成功。
 *
 * **不是**钉「用解析出来的真实路径落盘」那一行：普通目录上它与词法路径逐字节相同，
 * 单独把它退回去这两条照样绿（实测）。理由写在 `uploads.ts` 的 `reserveUploadPath` 里。
 */
describe('判定与落盘之间那一拍', () => {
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

/**
 * **复验那一步自己的破坏面。**
 *
 * `confirmLanded` 认出"落到外面去了"之后要把那份东西收掉。但它拿到的只是一条**路径**，
 * 而这个函数存在的理由恰恰是竞态——路径在竞态下指向谁并不由它说了算。
 *
 * 这里的手法与上面几组同构，只是那一拍挪到**写入成功之后、复验解析之前**：字节
 * 已经正确落在工作区内的真 `uploads/`，随后真目录被 `mv` 走、`uploads` 换成指向外部
 * 的软链。于是复验解析出来的 `landed` 是**别人的一份既有文件**。
 */
describe('复验删除的那一下，别删到不属于本次上传的东西', () => {
  /**
   * **写入成功之后**才把 `uploads` 换掉。
   *
   * 触发器挂在 `lstatSync` 上，且只在它**答出"这份东西存在"**的那一次动手：挑名字
   * 那几次问的都是还不存在的名字（回 `undefined`，不动），而落盘之后 `identityOf`
   * 问的是刚写出来的那一份（答得出来）——那一刻正是「写对了、复验还没开始」。
   *
   * 答案照旧是真的：先算出真实结果，再动手换目录。
   */
  function swapAfterWrite(root: string, outsideDir: string, name: string): void {
    const uploads = path.join(root, 'uploads');
    const stash = path.join(root, '真目录被挪走了');
    vi.mocked(lstatSync).mockImplementation(((target: fs.PathLike, options?: unknown) => {
      const answer = (realLstatSync as (t: fs.PathLike, o?: unknown) => fs.Stats | undefined)(
        target,
        options,
      );
      const alreadySwapped =
        (realLstatSync as (t: fs.PathLike, o?: unknown) => fs.Stats | undefined)(uploads, {
          throwIfNoEntry: false,
        })?.isSymbolicLink() === true;
      if (answer !== undefined && path.basename(String(target)) === name && !alreadySwapped) {
        fs.renameSync(uploads, stash);
        fs.symlinkSync(outsideDir, uploads);
      }
      return answer;
    }) as unknown as typeof lstatSync);
  }

  it('落点被换成别人的文件时不删它——那不是本次写出去的那一份', async () => {
    const { home, root } = freshWorkspace();
    const outsideDir = path.join(home, '外面那个目录');
    fs.mkdirSync(outsideDir, { recursive: true });
    const victim = path.join(outsideDir, '报告.pdf');
    fs.writeFileSync(victim, '别人的文件', 'utf8');
    fs.mkdirSync(path.join(root, 'uploads'), { recursive: true });
    swapAfterWrite(root, outsideDir, '报告.pdf');

    await expect(
      saveUploadTo(root, '报告.pdf', Buffer.from('正文').toString('base64'), resolver),
    ).rejects.toThrow();

    // 唯一要守的一句：复验开始前就存在的、别人的那份文件还在。
    expect(fs.existsSync(victim)).toBe(true);
    expect(fs.readFileSync(victim, 'utf8')).toBe('别人的文件');
  });

  /**
   * 收拾那一步**自己**失败时（落点成了目录、权限不够），不许把裸 errno 抛上去。
   *
   * 与本仓给 `mkdir` 补的那条是同一条规矩：界面会把宿主的消息原样上屏，而
   * `EISDIR: … rm returned … /私有绝对路径` 既违措辞规范又泄目录结构。
   */
  it('收拾那一步自己失败时，给的仍是那句人话', async () => {
    const { home, root } = freshWorkspace();
    const outsideDir = path.join(home, '外面那个目录');
    // 落点是一个**目录**：不带 recursive 的 rm 对它会抛 EISDIR。
    fs.mkdirSync(path.join(outsideDir, '报告.pdf'), { recursive: true });
    fs.mkdirSync(path.join(root, 'uploads'), { recursive: true });
    swapAfterWrite(root, outsideDir, '报告.pdf');

    const error = await saveUploadTo(
      root,
      '报告.pdf',
      Buffer.from('正文').toString('base64'),
      resolver,
    ).then(
      () => undefined,
      (reason: unknown) => reason,
    );

    expect(error).toBeInstanceOf(HostError);
    expect((error as HostError).message).not.toMatch(/EISDIR|EACCES|EPERM|rm returned/);
    expect((error as HostError).message).not.toContain(root);
  });

  /**
   * **身份对得上、`rm` 仍然失败——收拾那一步自己的失败不许改口。**
   *
   * 上面那条（落点是目录）走不到 `rm`：目录的 inode 与本次写出去那份对不上，认领那一
   * 关就 `return` 了。**因此它守不住"咽掉自身失败"这件事**——实测：保留 inode 认领、
   * 只把 try/catch 拆掉，整份用例全绿。
   *
   * 有区分力的现场得让 `rm` 真的跑起来又真的失败：字节**本来就**落在 `outsideDir`
   * （身份自然相等），落盘之后把那个目录 chmod 成 `0555`——unlink 要的是**目录**的
   * 写权限，于是 `rm` 抛 EACCES。断言仍落在「抛的是不是那句人话」上。
   */
  it.runIf(process.getuid?.() !== 0)('收拾那一步真的失败时，给的仍是那句人话', async () => {
    const { home, root } = freshWorkspace();
    const outsideDir = path.join(home, '外面那个目录');
    fs.mkdirSync(outsideDir, { recursive: true });
    // 先让字节落到外面去（与上面那组同一个手法）。
    afterResolving = {
      name: 'authorized_keys',
      run: swapUploadsToSymlink(root, outsideDir),
    };
    // 落盘之后、收拾之前，把那个目录变成删不动的。
    lockAfterWrite(outsideDir, 'authorized_keys');

    try {
      const error = await saveUploadTo(
        root,
        'authorized_keys',
        Buffer.from('ATTACKER-KEY').toString('base64'),
        resolver,
      ).then(
        () => undefined,
        (reason: unknown) => reason,
      );

      expect(error).toBeInstanceOf(HostError);
      expect((error as HostError).message).not.toMatch(/EACCES|EPERM|unlink|rm returned/);
      expect((error as HostError).message).not.toContain(root);
    } finally {
      fs.chmodSync(outsideDir, 0o755);
    }
  });

  /** 答完"这份在"之后，把它所在的目录锁成只读——`rm` 于是真的会失败。 */
  function lockAfterWrite(dir: string, name: string): void {
    vi.mocked(lstatSync).mockImplementation(((target: fs.PathLike, options?: unknown) => {
      const answer = (realLstatSync as (t: fs.PathLike, o?: unknown) => fs.Stats | undefined)(
        target,
        options,
      );
      if (answer !== undefined && path.basename(String(target)) === name) {
        fs.chmodSync(dir, 0o555);
      }
      return answer;
    }) as unknown as typeof lstatSync);
  }

  /**
   * **取身份那一次 syscall 自己失败时，也不许把裸 errno 抛上去。**
   *
   * `lstatSync(target, { throwIfNoEntry: false })` **只吞 ENOENT**，而这一步会撞上的
   * 恰恰不是 ENOENT：`mv uploads stash && ln -s uploads uploads` 给的是 ELOOP，换成
   * 普通文件是 ENOTDIR，chmod 掉是 EACCES。
   *
   * 后果有两个，第二个更要紧：一句英文 errno 加绝对路径原样上屏，**以及整个
   * `confirmLanded` 根本没被进入**——containment 复验与收拾全跳过。
   *
   * 那一拍借 `writeFile` 的完成时刻插入：字节是真写下去的，只是写完之后 `uploads`
   * 变成了一条自指链接。
   */
  it('取身份那一步撞上 ELOOP 时，给的仍是那句人话', async () => {
    const { root } = freshWorkspace();
    const uploads = path.join(root, 'uploads');
    const stash = path.join(root, '真目录被挪走了');
    vi.mocked(hookedWriteFile).mockImplementation((async (...args: unknown[]) => {
      const done = await (realWriteFile as (...a: unknown[]) => Promise<void>)(...args);
      fs.renameSync(uploads, stash);
      fs.symlinkSync('uploads', uploads);
      return done;
    }) as unknown as typeof hookedWriteFile);

    const error = await saveUploadTo(
      root,
      '报告.pdf',
      Buffer.from('正文').toString('base64'),
      resolver,
    ).then(
      () => undefined,
      (reason: unknown) => reason,
    );

    expect(error).toBeInstanceOf(HostError);
    expect((error as HostError).message).not.toMatch(/ELOOP|ENOTDIR|EACCES|lstat/);
    expect((error as HostError).message).not.toContain(root);
  });
});
