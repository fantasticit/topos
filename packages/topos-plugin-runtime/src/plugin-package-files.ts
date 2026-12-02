import { constants } from 'node:fs';
import { chmod, lstat, mkdir, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { syncPluginDirectory } from './plugin-install-store.js';

export const PLUGIN_PACKAGE_LIMITS = Object.freeze({
  files: 50_000,
  depth: 64,
  bytes: 1024 ** 3,
  fileBytes: 256 * 1024 ** 2,
});

/** 拒绝链接和特殊文件，限制递归成本；复制与检查共用边界。 */
export async function visitPluginFiles(
  root: string,
  file: (absolute: string, relative: string) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  let files = 0;
  let entries = 0;
  let bytes = 0;
  const visit = async (relative: string, depth: number): Promise<void> => {
    signal?.throwIfAborted();
    const absolute = path.join(root, relative);
    const info = await lstat(absolute);
    if (depth > PLUGIN_PACKAGE_LIMITS.depth || info.isSymbolicLink()) {
      throw new Error('插件目录包含链接或层级过深，请重新生成发行目录。');
    }
    if (info.isDirectory()) {
      const names = await readdir(absolute);
      entries += names.length;
      if (entries > PLUGIN_PACKAGE_LIMITS.files) {
        throw new Error('插件目录条目过多，请缩小发行内容后重试。');
      }
      const normalized = names.map((name) => name.normalize('NFC').toLowerCase());
      if (new Set(normalized).size !== names.length) {
        throw new Error('插件文件名在目标系统上冲突，请调整文件名。');
      }
      for (const name of names) {
        if (
          /[<>:"\\|?*]/u.test(name) ||
          [...name].some((char) => char.charCodeAt(0) < 32) ||
          /[. ]$/u.test(name) ||
          /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name)
        ) {
          throw new Error('插件包含目标系统不支持的文件名，请调整文件名。');
        }
        await visit(path.join(relative, name), depth + 1);
      }
      return;
    }
    files += 1;
    bytes += info.size;
    if (
      !info.isFile() ||
      files > PLUGIN_PACKAGE_LIMITS.files ||
      bytes > PLUGIN_PACKAGE_LIMITS.bytes ||
      info.size > PLUGIN_PACKAGE_LIMITS.fileBytes
    ) {
      throw new Error('插件内容类型或大小超出支持范围，请选择受支持的发行目录。');
    }
    await file(absolute, relative);
  };
  if (!(await lstat(root)).isDirectory()) {
    throw new Error('请选择真实插件目录，不支持链接或普通文件。');
  }
  await visit('', 0);
}

export async function copyPluginPackage(
  source: string,
  destination: string,
  signal?: AbortSignal,
): Promise<void> {
  await mkdir(destination, { mode: 0o700 });
  await visitPluginFiles(
    source,
    async (absolute, relative) => {
      const target = path.join(destination, relative);
      await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      const input = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const info = await input.stat();
        if (!info.isFile() || info.size > PLUGIN_PACKAGE_LIMITS.fileBytes) {
          throw new Error('插件复制期间内容发生变化，请重新检查。');
        }
        const output = await open(target, 'wx', 0o600);
        try {
          const buffer = Buffer.alloc(64 * 1024);
          let total = 0;
          for (;;) {
            signal?.throwIfAborted();
            const { bytesRead } = await input.read(buffer);
            if (bytesRead === 0) {
              break;
            }
            total += bytesRead;
            if (total > info.size) {
              throw new Error('插件复制期间内容发生变化，请重新检查。');
            }
            await output.writeFile(buffer.subarray(0, bytesRead));
          }
          if (total !== info.size) {
            throw new Error('插件复制期间内容发生变化，请重新检查。');
          }
          await chmod(target, 0o600 | (info.mode & 0o111));
          await output.sync();
        } finally {
          await output.close();
        }
      } finally {
        await input.close();
      }
    },
    signal,
  );
  await syncPackageDirectories(destination);
}

async function syncPackageDirectories(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      await syncPackageDirectories(path.join(dir, entry.name));
    }
  }
  await syncPluginDirectory(dir);
}
