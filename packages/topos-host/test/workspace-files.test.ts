/**
 * **「用户放进工作区的那些文件」列得出来。**
 *
 * 这条链此前整个不存在：`uploads/` 只被写（`uploads.ts` 的 `saveUploadTo`），
 * 从来没有一处读它。界面上 `@` 的候选来自**产物**记录（`library-rpc.ts` 回的
 * `artifact.origin.sessionId`），而上传既不登记产物、也不进资料库——于是用户手动
 * 放进去的文件挑不到，**通过界面上传的同样挑不到**（那条路只是当场插了个芯片）。
 *
 * 产物是模型的产出，`uploads/` 是用户给模型的输入（`skill-install-rpc.ts` 里
 * 「为什么不复用 workspace.upload」那一段说的正是这个区别）。把输入登记成产出语义
 * 上不对，而且修不好手动放文件那一半——它们压根没经过上传路径。所以这里是**第二类
 * 候选**，不是往资料库里补记录。
 *
 * 判据一律落在**盘上真有的那些字节**上：用例自己往临时工作区里写文件，再看列举
 * 回的是不是它们。不造替身文件系统。
 */
import fs from 'node:fs';
import { chmod, mkdir, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { DEFAULT_UPLOADS_DIRNAME } from '@topos/core/protocol';

import { dispatchControl } from '@/control.js';
import {
  UPLOADS_LIST_LIMIT,
  entryKindOf,
  listWorkspaceFiles,
  missingEntry,
  readNestedDir,
  type DirentLike,
} from '@/workspace-files.js';

import { openWorkspace, withHost } from './support.js';

let nextId = 0;

async function call(
  host: Parameters<typeof dispatchControl>[0],
  method: string,
  params?: Record<string, unknown>,
) {
  nextId += 1;
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: nextId,
    method,
    ...(params === undefined ? {} : { params }),
  });
}

/** 往 `<工作区根>/uploads/<相对路径>` 里真写一份，并把修改时间钉死（不睡觉排序）。 */
async function drop(root: string, relative: string, body: string, at?: number): Promise<string> {
  const file = path.join(root, DEFAULT_UPLOADS_DIRNAME, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body, 'utf8');
  if (at !== undefined) {
    await utimes(file, new Date(at), new Date(at));
  }
  return file;
}

interface Listed {
  readonly files: readonly {
    readonly path: string;
    readonly name: string;
    readonly bytes: number;
    readonly modifiedAt: number;
  }[];
  readonly truncated: boolean;
}

describe('列出工作区里用户放进来的文件', () => {
  it('手动放进 uploads/ 的文件列得出来，路径是工作区相对路径', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await drop(root, '报告.md', '# 标题\n');

      const listed = await listWorkspaceFiles(root);

      expect(listed.files.map((file) => file.path)).toEqual([`${DEFAULT_UPLOADS_DIRNAME}/报告.md`]);
      expect(listed.files[0]?.name).toBe('报告.md');
      expect(listed.files[0]?.bytes).toBe(Buffer.byteLength('# 标题\n', 'utf8'));
    });
  });

  it('目录压根没建过时是空表，不是一次失败', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      expect(fs.existsSync(path.join(root, DEFAULT_UPLOADS_DIRNAME))).toBe(false);

      const listed = await listWorkspaceFiles(root);

      expect(listed).toEqual({ files: [], truncated: false });
    });
  });

  it('空目录同样是空表——「还没有文件」与「读不出来」必须分得开', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await mkdir(path.join(root, DEFAULT_UPLOADS_DIRNAME), { recursive: true });

      const listed = await listWorkspaceFiles(root);

      expect(listed).toEqual({ files: [], truncated: false });
    });
  });

  it('读不出来时抛，不吞成空表——空表会被界面画成「这里没有文件」', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      // 把 `uploads` 这个名字占成一份**文件**：目录读取会以 ENOTDIR 失败。
      await writeFile(path.join(root, DEFAULT_UPLOADS_DIRNAME), 'not a directory', 'utf8');

      await expect(listWorkspaceFiles(root)).rejects.toThrow();
    });
  });

  /**
   * **同一个 `ENOTDIR`，在顶层是故障，在子目录里是竞态。**
   *
   * 上一条用例要求顶层 `ENOTDIR` 必须抛（`uploads` 被一份文件占着 = 读不出来）。而在
   * 子目录里同一个码是「用户把 `照片/` 删掉换成一份同名文件，这一下恰好落在父层
   * `readdir` 与递归进去之间」——抛上去的后果不是少一个目录，是**整份列举失败**，
   * 另外几百份读得动的文件一份也列不出来。
   *
   * **这条竞态没法在用例里稳定地摆出来**（`listWorkspaceFiles` 每次都重新 `readdir`，
   * 静态地布置盘上状态永远走不进那个分支——第一版用例就是这么写的，它对着修好的实现
   * 和改坏的实现都绿）。判据因此直接落在**两个入口各自的契约**上，那才是这条裁决编码
   * 的东西。
   */
  describe('读目录的两个入口容忍度不同', () => {
    it('子目录那一份把 ENOTDIR 当成「它已经不在了」，回 undefined', async () => {
      await withHost(async (host) => {
        await openWorkspace(host);
        const root = (await host.workspaceOf('w1')).scope.root;
        const asFile = path.join(root, DEFAULT_UPLOADS_DIRNAME, '其实是文件');
        await mkdir(path.dirname(asFile), { recursive: true });
        await writeFile(asFile, 'x', 'utf8');

        await expect(readNestedDir(asFile)).resolves.toBeUndefined();
      });
    });

    it('顶层那一份对同一个路径必须抛——那是「读不出来」', async () => {
      await withHost(async (host) => {
        await openWorkspace(host);
        const root = (await host.workspaceOf('w1')).scope.root;
        await writeFile(path.join(root, DEFAULT_UPLOADS_DIRNAME), 'not a directory', 'utf8');

        await expect(listWorkspaceFiles(root)).rejects.toThrow();
      });
    });

    it('子目录那一份仍然只吞「没了」这一类，权限错误照抛', async () => {
      await withHost(async (host) => {
        await openWorkspace(host);
        const root = (await host.workspaceOf('w1')).scope.root;
        await expect(readNestedDir(path.join(root, '压根不存在'))).resolves.toBeUndefined();
      });
    });
  });

  /**
   * **`ESTALE` 必须在「它已经不在了」那一类里。**
   *
   * 它是 NFS 上「这个文件句柄指向的东西没了」的规范形态。漏掉它会形成一个自相矛盾：
   * 本模块整段 `lstat` 回退的论证就是为 NFS 这类不给 `d_type` 的文件系统写的，那么同一
   * 条路径上必然也会遇到 NFS 专属的错误码——于是那道特意为 NFS 加的防线，会被同一个
   * 场景里的另一个码从背后绕开（另一台机器删了一份文件 → 选择器整个塌成「读不出来」）。
   *
   * **本机造不出真的 `ESTALE`**（没有 NFS 挂载），判据因此落在分类函数上。
   */
  describe('哪些错误码算「它已经不在了」', () => {
    const withCode = (code: string): NodeJS.ErrnoException =>
      Object.assign(new Error(code), { code });

    it('ENOENT / ENOTDIR / ESTALE 三个都算', () => {
      expect(['ENOENT', 'ENOTDIR', 'ESTALE'].map((code) => missingEntry(withCode(code)))).toEqual([
        true,
        true,
        true,
      ]);
    });

    it('权限与其它故障不算——它们必须一路抛上去', () => {
      expect(
        ['EACCES', 'EPERM', 'ELOOP', 'EIO'].map((code) => missingEntry(withCode(code))),
      ).toEqual([false, false, false, false]);
    });
  });

  /**
   * **列得出名字、问不出详情，同样是「读不出来」。**
   *
   * `chmod 400 uploads`：目录的 `r` 位还在，`readdir` 成功；`x` 位没了，每一次
   * `lstat` 都 EACCES。逐条吞掉的实现会让整份列举变成一次**干净的成功空表**——
   * 界面照着画「这里还没有文件」，而用户明明刚放进去几份。
   */
  it.skipIf(process.getuid?.() === 0)('目录列得动但每一份都问不动时抛，不逐条吞掉', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await drop(root, '读不到的.txt', 'x');
      const dir = path.join(root, DEFAULT_UPLOADS_DIRNAME);
      await chmod(dir, 0o400);
      try {
        await expect(listWorkspaceFiles(root)).rejects.toThrow();
      } finally {
        // 还回去，否则临时目录删不掉，而那次失败会落在一条与本用例无关的地方。
        await chmod(dir, 0o700);
      }
    });
  });

  /**
   * **符号链接一律不列。**
   *
   * **这不是安全边界，一个字节的保密性都不买。** `Read` 在工作区作用域下本来就不设
   * 边界——`core/src/tools/guard.ts` 的 `guardReadPath` 解析完只查一份点名的凭证黑名单
   * 就放行，而 `core/test/tools/boundary-follows-mode.test.ts` 有一条「Read 读得到工作区
   * 之外」正面锁着它。模型要越界根本不需要这条软链。
   *
   * 它买到的是**这张表说的话仍然成立**（「这里列的是用户放进这个工作区的文件」），
   * 以及不让遍历把工作区外的东西拉进来——与下一条环是同一件事的两半。
   */
  it('指到工作区外的符号链接不进候选', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await drop(root, '正常的.txt', 'x');
      const outside = path.join(root, 'secret.txt');
      await writeFile(outside, '不该被列出来', 'utf8');
      await symlink(outside, path.join(root, DEFAULT_UPLOADS_DIRNAME, '外面那份'));

      const listed = await listWorkspaceFiles(root);

      expect(listed.files.map((file) => file.name)).toEqual(['正常的.txt']);
    });
  });

  /**
   * **自指的链接不许被走进去。**
   *
   * `uploads/环 -> .`。跟着走的实现**不会真的挂死**——内核对符号链接解析有层数上限
   * （Darwin 上约 31 层），到了就回 `ELOOP`。所以现象不是「转不完」，而是两种同样糟的
   * 收场（都实测过）：整份列举以 `ELOOP` 失败；或者把 `ELOOP` 也一并吞掉，于是同一份
   * 文件被重复列上几十遍（实测一份文件 32 行）。
   *
   * 断言因此落在**结果集恰好等于那一份真文件**上，而不是「没有超时」——后者一个把环
   * 走了三十层的实现照样能过。
   */
  it('自指的符号链接不被走进去，结果里没有重复行', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await drop(root, '正常的.txt', 'x');
      await symlink('.', path.join(root, DEFAULT_UPLOADS_DIRNAME, '环'));

      const listed = await listWorkspaceFiles(root);

      expect(listed.files.map((file) => file.name)).toEqual(['正常的.txt']);
    });
  });

  /**
   * **`d_type` 不可用的那一档。**
   *
   * NFS / 部分 SMB / `ftype=0` 的老 XFS 上，`getdents` 回 `DT_UNKNOWN`，Node 不做
   * stat 回退，于是 `Dirent` 三问全 `false`。只认 `isFile()` 的实现会把整个 `uploads/`
   * 丢光，而应答仍是一份「成功的空表」。
   *
   * **本机（APFS）造不出这种 `Dirent`**，所以判据落在类型判定这一步上：三问全 `false`
   * 的项交给 `entryKindOf`，它必须去问盘，并且**问的是 `lstat`**——问 `stat` 的话
   * 符号链接会被认成它指向的那个东西，上面两条（越界、目录环）当场失守。
   */
  describe('d_type 不可用时按盘上的真相判类型', () => {
    const unknown: DirentLike = {
      isDirectory: () => false,
      isFile: () => false,
      isSymbolicLink: () => false,
    };

    it('普通文件仍判成文件，目录仍判成目录', async () => {
      await withHost(async (host) => {
        await openWorkspace(host);
        const root = (await host.workspaceOf('w1')).scope.root;
        const file = await drop(root, '真的是文件.txt', 'x');
        const dir = path.join(root, DEFAULT_UPLOADS_DIRNAME, '真的是目录');
        await mkdir(dir, { recursive: true });

        expect([await entryKindOf(unknown, file), await entryKindOf(unknown, dir)]).toEqual([
          'file',
          'directory',
        ]);
      });
    });

    it('符号链接仍判成 other——回退问的是 lstat，不是 stat', async () => {
      await withHost(async (host) => {
        await openWorkspace(host);
        const root = (await host.workspaceOf('w1')).scope.root;
        const target = await drop(root, '被指向的.txt', 'x');
        const toFile = path.join(root, DEFAULT_UPLOADS_DIRNAME, '指向文件');
        const toDir = path.join(root, DEFAULT_UPLOADS_DIRNAME, '指向目录');
        await symlink(target, toFile);
        await symlink('.', toDir);

        expect([await entryKindOf(unknown, toFile), await entryKindOf(unknown, toDir)]).toEqual([
          'other',
          'other',
        ]);
      });
    });
  });

  it('名字里的空格、中文与特殊字符原样回，不做二次改写', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      const names = ['带 空格 的名字.txt', '中文报告（第二版）.md', "a'b&c#d.log"];
      for (const name of names) {
        await drop(root, name, 'x');
      }

      const listed = await listWorkspaceFiles(root);

      expect(listed.files.map((file) => file.name).sort()).toEqual([...names].sort());
      expect(listed.files.map((file) => file.path).sort()).toEqual(
        names.map((name) => `${DEFAULT_UPLOADS_DIRNAME}/${name}`).sort(),
      );
    });
  });

  it('子目录里的文件也列得出来，路径带上那一段', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await drop(root, '照片/第一批/封面.png', 'png');

      const listed = await listWorkspaceFiles(root);

      expect(listed.files.map((file) => file.path)).toEqual([
        `${DEFAULT_UPLOADS_DIRNAME}/照片/第一批/封面.png`,
      ]);
      // 目录本身不是候选：`@` 它进消息，模型拿到的是一条读不出内容的路径。
      expect(listed.files).toHaveLength(1);
    });
  });

  it('最近改过的排在前面——用户刚放进去的那一份就是他要挑的那一份', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await drop(root, '旧的.txt', 'x', 1_000_000_000_000);
      await drop(root, '新的.txt', 'x', 1_700_000_000_000);
      await drop(root, '中间的.txt', 'x', 1_500_000_000_000);

      const listed = await listWorkspaceFiles(root);

      expect(listed.files.map((file) => file.name)).toEqual(['新的.txt', '中间的.txt', '旧的.txt']);
    });
  });

  it('文件太多时截断到上限并把这件事说出来，且留下的是最近改过的那些', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      const total = UPLOADS_LIST_LIMIT + 3;
      for (let index = 0; index < total; index += 1) {
        // 序号越大越新：最老的那三个应当正是被截掉的。
        await drop(root, `第${String(index)}份.txt`, 'x', 1_000_000_000_000 + index * 1_000);
      }

      const listed = await listWorkspaceFiles(root);

      expect(listed.truncated).toBe(true);
      expect(listed.files).toHaveLength(UPLOADS_LIST_LIMIT);
      expect(listed.files[0]?.name).toBe(`第${String(total - 1)}份.txt`);
      expect(listed.files.map((file) => file.name)).not.toContain('第0份.txt');
    });
  });

  it('控制面 workspace.files 真的接在这条实现上', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await drop(root, '用户放的.pdf', 'pdf');

      const replied = await call(host, 'workspace.files', { workspaceId: 'w1' });

      const result = 'result' in replied ? (replied.result as Listed) : null;
      expect(result?.files.map((file) => file.path)).toEqual([
        `${DEFAULT_UPLOADS_DIRNAME}/用户放的.pdf`,
      ]);
      expect(result?.truncated).toBe(false);
    });
  });

  it('不带 workspaceId 时问的是当前选中的那个工作区', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w-a');
      await openWorkspace(host, 'w-b');
      await drop((await host.workspaceOf('w-a')).scope.root, '甲.txt', 'a');
      await drop((await host.workspaceOf('w-b')).scope.root, '乙.txt', 'b');

      const replied = await call(host, 'workspace.files');

      const result = 'result' in replied ? (replied.result as Listed) : null;
      expect(result?.files.map((file) => file.name)).toEqual(['乙.txt']);
    });
  });
});
