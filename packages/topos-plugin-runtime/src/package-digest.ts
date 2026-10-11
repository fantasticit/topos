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

async function fileDigests(
  root: string,
  current: string,
  options: PluginPackageDigestOptions,
): Promise<readonly string[]> {
  const lines: string[] = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const full = path.join(current, entry.name);
    if (current === root && skippedAtRoot(entry, options)) {
      continue;
    }
    if (entry.isSymbolicLink()) {
      throw new Error(`插件目录含符号链接：${full}。`);
    }
    if (entry.isDirectory()) {
      // eslint-disable-next-line no-await-in-loop -- 摘要必须覆盖确定的完整目录树。
      lines.push(...(await fileDigests(root, full, options)));
    } else if (entry.isFile()) {
      // eslint-disable-next-line no-await-in-loop -- 与路径、可执行语义一起按确定顺序进入摘要。
      const [bytes, info] = await Promise.all([readFile(full), lstat(full)]);
      const relative = path.relative(root, full).split(path.sep).join('/');
      lines.push(`${relative}\0${info.mode & 0o111}\0${sha256(bytes)}`);
    }
  }
  return lines;
}

/** 插件包内容摘要：路径、可执行位与文件字节按确定顺序进入 sha256；拒绝符号链接。 */
export async function pluginPackageDigest(
  root: string,
  options: PluginPackageDigestOptions = {},
): Promise<string> {
  const lines = await fileDigests(root, root, options);
  return `sha256:${sha256([...lines].sort().join('\n'))}`;
}
