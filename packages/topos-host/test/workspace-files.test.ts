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
   * 这不是洁癖：`uploads/外面那份 -> ../secret.txt` 被列成候选，用户挑中它就把一条
   * **工作区外**的路径塞进了发给模型的消息里。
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
   * **目录环不许让列举挂住。**
   *
   * `uploads/环 -> .` 是一条自指的链接。跟着走的实现会无限递归下去，而现象是用户
   * 按了 `@` 之后选择器永远停在「正在读取」——一次挂起比一次失败难查得多。
   */
  it('自指的符号链接不导致无限递归', async () => {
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
