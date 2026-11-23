/**
 * `WorkspaceFs` 的 Node 实现：工具面看得见的工作区文件。
 *
 * 与本层其余适配器同规矩——**只做最薄的转接，不含任何判定**。
 * 「这个路径在不在工作区内」由 `src/tools/guard.ts` 判定（它复用 `src/scope/`
 * 那一份实现），到这里时路径已经是可以直接用的绝对路径。适配层再判一次的诱惑必须
 * 抵住：两处判定必然漂移，而漂移的表现是「某种写法能穿出去」。
 *
 * 为什么不并进 `src/store/local/`：那里是 `AGENT_HOME` 的持久化面（只追加、
 * 按前缀列举、内容寻址），可以整体换成对象存储；工作区文件需要随机读写、
 * 保留可执行位、rename 的原子性，换不了。语义不同，不要混用（见 `store/types.ts`）。
 */
import { lstat, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { stripBom } from '../store/text.js';
import type { WorkspaceFileEntry, WorkspaceFs, WorkspaceListOptions } from '../tools/ports.js';

/**
 * 递归枚举普通文件。
 *
 * `withFileTypes` 的判定**不跟随符号链接**（`isFile()` 对链接为假），这正是要的：
 * 一条指向工作区之外的链接若被当成普通文件枚举出来，紧接着它就会被当作交付物收录，
 * 而那是一条绕过边界判定的路。
 */
async function walk(dir: string, into: WorkspaceFileEntry[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, into);
    } else if (entry.isFile()) {
      const info = await stat(full);
      into.push({ path: full, bytes: info.size, modifiedAt: info.mtimeMs });
    }
  }
}

export function createNodeWorkspaceFs(): WorkspaceFs {
  return Object.freeze({
    /*
     * **剥掉开头的 BOM**，与 `tools/fs-read.ts` 那条路对齐。
     *
     * 那一侧走 `TextDecoder`（`ignoreBOM` 默认为假，规范要求剥），这一侧走 Node 的
     * `'utf8'`（不剥）。两条路读同一个文件会得到**两个不同的字符串**，而本方法交出去
     * 的内容同样直接进模型的上下文（插件正文资产、工作区资料——见 `tools/ports.ts` 上的
     * 契约）：同一份文件不该因为它经哪个工具读进来而多出一个不可见字符。
     * 理由与范围写在 `../store/text.ts` 上。
     */
    readFile: async (absolutePath: string): Promise<string> =>
      stripBom(await readFile(absolutePath, 'utf8')),

    async writeFile(absolutePath: string, contents: string): Promise<void> {
      // 父目录自动创建：模型写一个新文件时不该被迫先跑一条 mkdir，
      // 那只是多一次往返，挡不住任何错误——目录名写错了照样会建出来。
      await mkdir(path.dirname(absolutePath), { recursive: true });
      await writeFile(absolutePath, contents, 'utf8');
    },

    async exists(absolutePath: string): Promise<boolean> {
      try {
        await stat(absolutePath);
        return true;
      } catch {
        return false;
      }
    },

    async readBytes(absolutePath: string): Promise<Uint8Array> {
      const buffer = await readFile(absolutePath);
      return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    },

    async writeBytes(absolutePath: string, content: Uint8Array): Promise<void> {
      await mkdir(path.dirname(absolutePath), { recursive: true });
      await writeFile(absolutePath, content);
    },

    async listFiles(
      absoluteRoot: string,
      options?: WorkspaceListOptions,
    ): Promise<readonly WorkspaceFileEntry[]> {
      if (options?.includeRootFile === true) {
        const entry = await lstat(absoluteRoot).catch(() => undefined);
        if (entry?.isFile() === true) {
          return [{ path: absoluteRoot, bytes: entry.size, modifiedAt: entry.mtimeMs }];
        }
      }
      const entries: WorkspaceFileEntry[] = [];
      await walk(absoluteRoot, entries);
      return entries.sort((left, right) => left.path.localeCompare(right.path));
    },
  });
}
