/**
 * 「临时文件 + fsync + rename」这一份原子替换，**全仓只此一处**。
 *
 * 从 `doc-store.ts` 抽出来，是因为插件落盘的配置写入（经 `@topos/core/extension` 的
 * `writeFileAtomic`）要的是一模一样的东西。抄一份过去的下场很具体：两份实现里迟早有一份漏掉 `fsync`，
 * 而漏掉的那一份在掉电时留下一个名字换好了、内容还在页缓存里的空文件——
 * 那种损坏只在别人的机器上、只在断电之后现形。
 *
 * **为什么不能直接 `writeFile` 覆写**：`writeFile` 先把目标截断成 0 字节再往里写。
 * 进程在这两步之间被杀，磁盘上留下的就是一个空的或半截的配置文件——而配置文件
 * 不像日志，坏一行还能续写，坏一半就是整份打不开。rename 在同一文件系统内是原子的，
 * 于是任何时刻的读者要么读到旧的完整内容，要么读到新的完整内容，没有第三种状态。
 */
import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/**
 * 私密文件的权限位。
 *
 * `DocStore` 的根典型取值是 `AGENT_HOME`，里面是会话日志全文、各插件落盘的个人事实、
 * 宿主存的模型档案（含明文密钥）。缺省的 0666 & ~umask（多数机器上 0644）意味着
 * 同机任何用户都读得到这些，而这些东西没有一样是打算给别人看的。
 */
export const PRIVATE_FILE_MODE = 0o600;
export const PRIVATE_DIRECTORY_MODE = 0o700;

/**
 * 原子替换。三个细节都不是可选的：
 *  1. 临时文件与目标**同目录**——跨文件系统的 rename 会以 `EXDEV` 失败，
 *     退化成 copy + unlink 就没有原子性可言；
 *  2. rename 之前 `fsync`——rename 只保证「要么旧要么新」，不保证新内容已落到介质，
 *     掉电时可能出现「名字换好了、内容还在页缓存里」，读到一个空文件；
 *  3. 失败时清掉临时文件——半截临时文件不会被读到，但会一直堆在配置目录里。
 *
 * 权限位跟着临时文件走：rename 保留源 inode 的权限，因此**建临时文件时就得对**，
 * 否则改的是一个马上要被替换掉的 inode。收紧必须发生在**创建的那一刻**：事后
 * `chmod` 有一个真实的窗口——rename 之后、chmod 之前文件已经可读。新建目录同样
 * 从创建时使用 0700：安全审计原始入参、会话日志与模型凭据都落在这套存储下，
 * 目录可枚举本身也会泄露任务和分片结构。
 */
export async function writeFileAtomic(
  file: string,
  /*
   * **字符串按 utf8 写，字节原样写。** 此前这一格只收 `string`，而真要写图片时
   * 传一个 Buffer 进来运行期碰巧是对的（Node 对 Buffer 忽略编码参数），类型上却是错的
   * ——那种"测不出来的错"正是这一格该说清楚的。判断写在下面那一句里，不靠调用方记得。
   */
  contents: string | Uint8Array,
  mode = PRIVATE_FILE_MODE,
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, 'w', mode);
    try {
      await handle.writeFile(contents, typeof contents === 'string' ? 'utf8' : null);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(temporary, file);
  } catch (cause) {
    await unlink(temporary).catch(() => undefined);
    throw cause;
  }
}

/** 扫描器或读者可能短暂占用文件；仍只做原子 rename，不退化为覆盖写。 */
async function renameWithRetry(temporary: string, file: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(temporary, file);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 4 || (code !== 'EPERM' && code !== 'EBUSY')) {
        throw error;
      }
      await delay(20 * 2 ** attempt);
    }
  }
}
