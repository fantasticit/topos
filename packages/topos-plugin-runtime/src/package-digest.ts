import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

interface PluginPackageDigestOptions {
  readonly ignoredRootDirectories?: readonly string[];
  /** 给了就只摘要根目录下这些条目（发行文件集）；不给则摘要整棵树。 */
  readonly includedRootEntries?: ReadonlySet<string>;
}

function skippedAtRoot(
  entry: { readonly name: string; isDirectory(): boolean },
  options: PluginPackageDigestOptions,
): boolean {
  if (options.includedRootEntries !== undefined && !options.includedRootEntries.has(entry.name)) {
    return true;
  }
  return entry.isDirectory() && options.ignoredRootDirectories?.includes(entry.name) === true;
}

/** 同时在途的文件读取上限：摘要要读上万个小文件，串行等 IO 是启动期的主要耗时，无界并发又会撞 EMFILE。 */
const MAX_CONCURRENT_READS = 32;
let activeReads = 0;
const waitingReads: Array<() => void> = [];

async function withReadSlot<T>(task: () => Promise<T>): Promise<T> {
  while (activeReads >= MAX_CONCURRENT_READS) {
    // eslint-disable-next-line no-await-in-loop -- 排队等空位，空位释放后重新检查。
    await new Promise<void>((resolve) => waitingReads.push(resolve));
  }
  activeReads += 1;
  try {
    return await task();
  } finally {
    activeReads -= 1;
    waitingReads.shift()?.();
  }
}

async function fileLine(root: string, full: string): Promise<string> {
  const [bytes, info] = await withReadSlot(() => Promise.all([readFile(full), lstat(full)]));
  const relative = path.relative(root, full).split(path.sep).join('/');
  return `${relative}\0${info.mode & 0o111}\0${sha256(bytes)}`;
}

/** 目录项并发展开；行序不依赖完成顺序（调用方排序后再进摘要）。符号链接先于一切 IO 判定并抛出。 */
async function fileDigests(
  root: string,
  current: string,
  options: PluginPackageDigestOptions,
): Promise<readonly string[]> {
  const pending: Promise<readonly string[]>[] = [];
  const entries = await withReadSlot(() => readdir(current, { withFileTypes: true }));
  for (const entry of entries) {
    const full = path.join(current, entry.name);
    if (current === root && skippedAtRoot(entry, options)) {
      continue;
    }
    if (entry.isSymbolicLink()) {
      await Promise.allSettled(pending);
      throw new Error(`插件目录含符号链接：${full}。`);
    }
    if (entry.isDirectory()) {
      pending.push(fileDigests(root, full, options));
    } else if (entry.isFile()) {
      pending.push(fileLine(root, full).then((line) => [line]));
    }
  }
  return (await Promise.all(pending)).flat();
}

/** 插件包内容摘要：路径、可执行位与文件字节按确定顺序进入 sha256；拒绝符号链接。 */
export async function pluginPackageDigest(
  root: string,
  options: PluginPackageDigestOptions = {},
): Promise<string> {
  if (!(await lstat(root)).isDirectory()) {
    throw new Error(`插件包根必须是真实目录：${root}。`);
  }
  const lines = await fileDigests(root, root, options);
  return `sha256:${sha256([...lines].sort().join('\n'))}`;
}
