import type {
  BrowsedDirectory,
  DirectoryListing,
} from '@/features/workspaces/model/directory-browse.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/**
 * 问宿主要一层目录。
 *
 * **失败一律抛，不吞成空表**（同 `workspace-file-commands.ts`）：吞掉之后，一次
 * 「没有权限读这个目录」会被画成一句正常的「这里没有子目录」，而用户没有任何办法
 * 分辨。调用方据此把宿主那句话原样摆出来——它本来就是写给人看的三段式。
 */
export async function browseDirectories(
  bridge: HostBridge,
  target: string | undefined,
): Promise<DirectoryListing> {
  const reply = await bridge.call('path.browse', target === undefined ? {} : { path: target });
  if (typeof reply !== 'object' || reply === null) {
    throw new Error('后台服务返回的目录清单无法解析。');
  }
  const raw = reply as Record<string, unknown>;
  const here = typeof raw.path === 'string' ? raw.path : '';
  if (here === '') {
    throw new Error('后台服务没有说出当前目录的位置，无法继续浏览。');
  }
  return {
    path: here,
    parent: typeof raw.parent === 'string' && raw.parent !== '' ? raw.parent : null,
    directories: Array.isArray(raw.directories) ? raw.directories.flatMap(directoryOf) : [],
    truncated: raw.truncated === true,
    hidden: typeof raw.hidden === 'number' && raw.hidden > 0 ? raw.hidden : 0,
  };
}

/** 认不出来的那一行整条丢掉，不补默认值——半份记录进选择器就是一条点了进不去的路径。 */
function directoryOf(raw: unknown): BrowsedDirectory[] {
  if (typeof raw !== 'object' || raw === null) {
    return [];
  }
  const row = raw as Record<string, unknown>;
  const name = typeof row.name === 'string' ? row.name : '';
  const path = typeof row.path === 'string' ? row.path : '';
  return name === '' || path === '' ? [] : [{ name, path }];
}
