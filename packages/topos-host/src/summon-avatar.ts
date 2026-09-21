/**
 * **按需取一张头像的字节。**
 *
 * ## 为什么头像不随 `summon.list` 一起发
 *
 * 那条方法在目录页、`/` 清单、`+` 菜单每次露面时都会被调。实测随仓那 23 个包共
 * 41 张头像、**10 MB**，base64 之后约 13 MB——随清单发就是每开一次选择器推十几兆
 * 过 WebSocket，而那一刻绝大多数卡片根本没进视口。
 *
 * 所以清单只回答「有没有、叫什么」（`SummonListing.avatar` 是一条相对包根的路径），
 * 字节由这一条按需单取，界面自己缓存。
 *
 * ## 三道闸，缺一条就是一个任意读文件
 *
 * 这条方法收的是**界面递回来的**包 id 与路径，而界面上那两个值来自模型可写的工作区
 * （第三方包可以自己声明 `avatar`）。因此：
 *
 *  1. **包 id 只能是这台机器上真的装着的那些**——从加载好的包里按 id 找根，
 *     而不是拿 id 去拼路径。拼路径的写法，一个 `../../` 的 id 就出去了。
 *  2. **相对路径逐段过 `isSafePathSegment`**（与清单解析器同一份实现，不另写一套
 *     「哪些写法算越界」的判定——两套必然漂移，漂松的方向是拿包外的文件冒充）。
 *  3. **解析之后仍要在包根之内**（`resolveWithinWorkspace`，与沙箱、插件资源路由
 *     同一份判定）：一条指向包外的软链，前两道都拦不住它。
 *
 * ## 认得的类型是白名单
 *
 * 回的是 `data:` URL 要用的那个 media type。**按后缀白名单**而不是"猜"或"透传"：
 * 一个 `.html` 头像会被 webview 当页面渲染，而它的内容来自第三方包。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { isSafePathSegment, resolveWithinWorkspace, type PathResolver } from '@topos/core';

import { HostError } from './errors.js';
import { managedAvatarLocator } from './avatar-upload.js';
import type { ToposHost } from './host.js';
import { kernelExpertPackagesOf } from './kernel-plugins.js';

/** 认得的图片类型。**白名单**，理由见文件头最后一节。 */
const MEDIA_TYPES: ReadonlyMap<string, string> = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.svg', 'image/svg+xml'],
]);

export interface AvatarBytes {
  readonly mediaType: string;
  /** base64。控制面是 JSON-RPC，塞不下裸字节（与 `workspace.upload` 同一条约定）。 */
  readonly bytes: string;
}

/**
 * 取一张头像。**取不到就抛**，不回空。
 *
 * 静默回空的现象是"这个专家没有头像"，与真的没声明头像一模一样——而后者是常态，
 * 于是一次接线错误会永久伪装成一个正常形态。
 */
export async function readSummonAvatar(
  host: ToposHost,
  id: string,
  relative: string,
): Promise<AvatarBytes> {
  const packages = await kernelExpertPackagesOf(host);
  const found = packages.find((one) => one.manifest.id === id);
  if (found === undefined) {
    throw new HostError('SUMMON_NOT_FOUND', `没有装着名为 ${id} 的 Agent 包。`);
  }
  const segments = relative.split('/').filter((one) => one !== '' && one !== '.');
  if (segments.length === 0 || segments.some((one) => !isSafePathSegment(one))) {
    throw new HostError('INVALID_PARAMS', 'path 必须是包根之下的相对路径。', { rpcCode: -32602 });
  }
  const mediaType = MEDIA_TYPES.get(
    path.extname(segments[segments.length - 1] ?? '').toLowerCase(),
  );
  if (mediaType === undefined) {
    throw new HostError(
      'INVALID_PARAMS',
      `不支持的头像类型；只认 ${[...MEDIA_TYPES.keys()].join(' / ')}。`,
      { rpcCode: -32602 },
    );
  }
  const resolved = resolveWithinPackage(found.root, segments, host.process.pathResolver);
  /*
   * **「读不到」才是「没有这张图」。** 存在性判定放在边界判定之后，顺序不能倒：
   * 先问"在不在"就得先解析一次，而那正是必须只有一份的那一半。
   */
  const bytes = await readFile(resolved).catch(() => {
    throw new HostError('SUMMON_NOT_FOUND', `${id} 里没有 ${relative} 这张头像。`);
  });
  return { mediaType, bytes: bytes.toString('base64') };
}

/**
 * **工作区里那些自建的头像。**（`topos-agent-identity` D3）
 *
 * 与上面那条**同一个语义、同一道闸**，差的只有根：那边是包根，这边是工作区目录。
 * 刻意不合成一个函数——「根从哪来」正是这两条各自要负责的那一半，合起来之后
 * 参数里就会多出一个"这是哪一种"的开关，而那种开关会渗进每一个调用点。
 *
 * 界面那一侧不分叉：`summon.avatar` 仍是唯一那条取头像字节的路，
 * 给了 `workspaceId` 就走这里。
 */
export async function readWorkspaceAvatar(
  host: ToposHost,
  workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>,
  relative: string,
): Promise<AvatarBytes> {
  const segments = relative.split('/').filter((one) => one !== '' && one !== '.');
  if (segments.length === 0 || segments.some((one) => !isSafePathSegment(one))) {
    throw new HostError('INVALID_PARAMS', 'path 必须是工作区之下的相对路径。', {
      rpcCode: -32602,
    });
  }
  const mediaType = MEDIA_TYPES.get(
    path.extname(segments[segments.length - 1] ?? '').toLowerCase(),
  );
  if (mediaType === undefined) {
    throw new HostError(
      'INVALID_PARAMS',
      `不支持的头像类型；只认 ${[...MEDIA_TYPES.keys()].join(' / ')}。`,
      { rpcCode: -32602 },
    );
  }
  const locator = managedAvatarLocator(segments.join('/'));
  if (locator !== undefined) {
    const bytes = await workspace.process.blobs.get(locator).catch(() => undefined);
    if (bytes !== undefined) {
      return { mediaType, bytes: Buffer.from(bytes).toString('base64') };
    }
  }
  const resolved = resolveWithinPackage(
    workspace.scope.paths.dir,
    segments,
    host.process.pathResolver,
  );
  const bytes = await readFile(resolved).catch(() => {
    throw new HostError('SUMMON_NOT_FOUND', `工作区里没有 ${relative} 这张头像。`);
  });
  return { mediaType, bytes: bytes.toString('base64') };
}

/**
 * 「解析出来还在不在包根之内」——**判定不在这里写，借的是全仓共用的那一份**
 * （`resolveWithinWorkspace`：先 realpath 逐段解析，再词法规范化，最后比边界；
 * 沙箱与插件资源路由 `plugin-assets.ts` 用的都是它）。它的第一个参数是**任意的根**，
 * 名字里的 workspace 只是它第一个调用点的名字；这里给的是包根。
 *
 * 这儿本来手写着一句 `realpath` + `startsWith`。它与那一份的差别只有一格，而那一格
 * 正好是攻击者说了算的：**悬空软链**（链在、目标还不在）realpath 解不出来，手写那版
 * 于是把一条指向包外的链归成「没有这张头像」，等于承认它是包内的正常路径；等目标
 * 落地，同一条链就成了包外文件的读取口。共用那份走 `readlink` 认得它，判越界。
 *
 * 软链成环（`SYMLINK_LOOP`）也归到这一句：它同样意味着这条 path 落不进包根。
 */
function resolveWithinPackage(
  root: string,
  segments: readonly string[],
  resolver: PathResolver,
): string {
  try {
    return resolveWithinWorkspace(root, segments.join(path.sep), resolver);
  } catch (cause) {
    throw new HostError('INVALID_PARAMS', 'path 指向了包根之外。', { rpcCode: -32602, cause });
  }
}
