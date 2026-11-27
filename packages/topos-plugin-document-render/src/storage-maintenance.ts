import { createHash } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { documentRenderCacheRoot } from '@topos/document-render';
import type { StorageMaintenanceContribution } from '@topos/plugin-node-api';

async function measure(directory: string): Promise<{ bytes: number; fingerprint: string }> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return [];
      }
      throw error;
    },
  );
  let bytes = 0;
  const hash = createHash('sha256');
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const target = path.join(directory, entry.name);
    const info = await lstat(target);
    if (info.isSymbolicLink()) {
      throw new Error('缓存含符号链接，无法安全计量。');
    }
    if (info.isDirectory()) {
      const child = await measure(target);
      bytes += child.bytes;
      hash.update(child.fingerprint);
    } else if (info.isFile()) {
      bytes += info.size;
      hash.update(`${entry.name}:${info.size}:${info.mtimeMs}`);
    }
  }
  return { bytes, fingerprint: hash.digest('hex') };
}
/** 旧缓存是进程共享目录，无法证明当前用户独占；只读计量，不获得清理授权。 */
export function documentStorageMaintenance(): StorageMaintenanceContribution {
  return {
    protocolVersion: 1,
    retention: async () => [],
    preview: async ({ process }) => {
      const usage = await measure(documentRenderCacheRoot(process.home));
      return [
        {
          id: 'preview-cache',
          title: '文档预览缓存',
          ...usage,
          clearable: false,
          reason: '此缓存由本机多个用户共享，当前无法证明独占使用，暂不支持手动清理。',
        },
      ];
    },
  };
}
