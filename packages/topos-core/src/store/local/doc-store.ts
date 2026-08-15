/**
 * `DocStore` 的本地盘实现：一份文档一个文件，写入走「临时文件 + fsync + rename」。
 *
 * **为什么不能直接 `writeFile` 覆写**：`writeFile` 先把目标截断成 0 字节再往里写。
 * 进程在这两步之间被杀，磁盘上留下的就是一个空的或半截的 `workspace.json`——
 * 而配置文件不像日志，坏一行还能续写，坏一半就是整个工作区打不开。
 * rename 在同一文件系统内是原子的，于是任何时刻的读者要么读到旧的完整内容，
 * 要么读到新的完整内容，不存在第三种状态。
 *
 * 键是不透明的：本实现把它映射成根目录下的相对路径，并强制结果落在根之内。
 * 根之外的绝对路径与含 `..` 的键在**触碰文件系统之前**就被拒绝——
 * 「先落盘再检查」等于没检查。
 */
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';

import type { DocKey, DocStore } from '../types.js';
import { StoreError } from '../types.js';

export interface LocalDocStoreOptions {
  /** 文档库根目录（典型取值是 AGENT_HOME）。所有文档都必须落在它之内。 */
  readonly root: string;
}

/** `\` 与 `/` 一律按分隔符处理：同一个键在两个平台必须指向同一份文档。 */
const SEPARATORS = /[\\/]+/;
const UNSAFE_SEGMENTS = new Set(['', '.', '..']);

/**
 * 原子写的中间态文件名（`<目标>.<uuid>.tmp`）。
 *
 * 枚举必须跳过它们：它们的键不稳定（uuid 每次都变），内容还可能是半截——
 * 正常路径上不会残留，但进程被杀就会。让崩溃残留物冒充一份真文档，
 * 比漏列一份名叫 `x.tmp` 的文档危险得多，因此按**完整的 uuid 形态**精确匹配，
 * 而不是笼统地过滤 `.tmp` 后缀。
 */
const TEMPORARY_FILE = /\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;

function invalidKey(key: DocKey, reason: string): StoreError {
  return new StoreError('INVALID_DOC_KEY', `文档键非法（${reason}）：${JSON.stringify(key)}`);
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

/** 前缀指向的其实是一份文档而不是命名空间：`readdir` 会以 ENOTDIR 失败。 */
function isNotDirectory(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOTDIR';
}

/**
 * 把键切成根内的安全段序列；任何越界形态都在此处被拒。
 *
 * 空序列表示"根本身"——只有枚举用得上（根命名空间），文档键不接受它。
 */
function splitKey(root: string, key: DocKey): string[] {
  if (typeof key !== 'string') {
    throw invalidKey(key, '必须是字符串');
  }
  if (key !== '' && key.trim() === '') {
    throw invalidKey(key, '不能为纯空白');
  }
  if (key.includes('\0')) {
    throw invalidKey(key, '不得含 NUL');
  }
  // 绝对键先相对化：根外的路径会得到以 `..` 开头的相对形式，随后被段校验拦下。
  const relative = path.isAbsolute(key) ? path.relative(root, key) : key;
  if (relative === '') {
    return [];
  }
  const segments = relative.split(SEPARATORS);
  for (const segment of segments) {
    if (UNSAFE_SEGMENTS.has(segment)) {
      throw invalidKey(key, segment === '..' ? '含 .. 或落在根之外' : '含空段或 . 段');
    }
  }
  return segments;
}

/** 把键解析成根内的绝对路径。 */
function resolveFile(root: string, key: DocKey): string {
  const segments = splitKey(root, key);
  if (segments.length === 0) {
    throw invalidKey(key, '不能为空');
  }
  return path.join(root, ...segments);
}

/**
 * 深度优先收集文档键。
 *
 * 只收常规文件：目录是本地实现的产物（对象存储里根本没有目录），
 * 把它当条目返回会让两种后端的返回形态就此分叉。
 */
async function collectKeys(dir: string, prefix: readonly string[], out: DocKey[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((cause: unknown) => {
    // 命名空间不存在，或前缀其实是一份文档——都不是错误，都是"这里没有文档"。
    if (isMissing(cause) || isNotDirectory(cause)) {
      return [];
    }
    throw cause;
  });
  for (const entry of entries) {
    const segments = [...prefix, entry.name];
    if (entry.isDirectory()) {
      await collectKeys(path.join(dir, entry.name), segments, out);
    } else if (entry.isFile() && !TEMPORARY_FILE.test(entry.name)) {
      out.push(segments.join('/'));
    }
  }
}

/**
 * 文档的创建权限：**只有属主读写**。
 *
 * 根典型取值是 `AGENT_HOME`，里面是会话日志全文、记忆里的个人事实、宿主存的模型
 * 档案（含明文密钥）。缺省的 0666 & ~umask（多数机器上 0644）意味着同机任何用户
 * 都读得到这些，而这些东西没有一样是打算给别人看的。
 *
 * 收紧必须发生在**创建的那一刻**：事后 `chmod` 有一个真实的窗口——rename 之后、
 * chmod 之前文件已经可读。目录权限不在这里管（`mkdir` 走缺省）：目录名本身不是
 * 秘密，而收紧目录会连带影响同一棵树下别的用途。
 */
const DOC_FILE_MODE = 0o600;

/**
 * 原子替换。三个细节都不是可选的：
 *  1. 临时文件与目标**同目录**——跨文件系统的 rename 会以 `EXDEV` 失败，
 *     退化成 copy + unlink 就没有原子性可言；
 *  2. rename 之前 `fsync`——rename 只保证「要么旧要么新」，不保证新内容已落到介质，
 *     掉电时可能出现「名字换好了、内容还在页缓存里」，读到一个空文件；
 *  3. 失败时清掉临时文件——半截临时文件不会被读到，但会一直堆在配置目录里。
 *
 * 权限位跟着临时文件走：rename 保留源 inode 的权限，因此**建临时文件时就得对**，
 * 否则改的是一个马上要被替换掉的 inode。
 */
async function writeAtomic(file: string, contents: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, 'w', DOC_FILE_MODE);
    try {
      await handle.writeFile(contents, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, file);
  } catch (cause) {
    await unlink(temporary).catch(() => undefined);
    throw cause;
  }
}

export function createLocalDocStore(options: LocalDocStoreOptions): DocStore {
  const root = path.resolve(options.root);
  const fileOf = (key: DocKey): string => resolveFile(root, key);

  return {
    async read(key: DocKey): Promise<string | null> {
      const file = fileOf(key);
      try {
        return await readFile(file, 'utf8');
      } catch (cause) {
        if (isMissing(cause)) {
          return null;
        }
        throw cause;
      }
    },

    async write(key: DocKey, contents: string): Promise<void> {
      await writeAtomic(fileOf(key), contents);
    },

    async exists(key: DocKey): Promise<boolean> {
      const file = fileOf(key);
      return stat(file).then(
        () => true,
        (cause: unknown) => {
          if (isMissing(cause)) {
            return false;
          }
          throw cause;
        },
      );
    },

    async list(prefix: DocKey = ''): Promise<readonly DocKey[]> {
      const segments = splitKey(root, prefix);
      const keys: DocKey[] = [];
      await collectKeys(path.join(root, ...segments), segments, keys);
      return keys.sort();
    },

    async delete(key: DocKey): Promise<boolean> {
      const file = fileOf(key);
      try {
        await unlink(file);
        return true;
      } catch (cause) {
        if (isMissing(cause)) {
          return false;
        }
        throw cause;
      }
    },
  };
}
