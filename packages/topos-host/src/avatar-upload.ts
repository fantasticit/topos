/**
 * **自建 Agent 与自建小队的头像落盘。**（`topos-agent-identity` D2 / D4）
 *
 * 随仓那一侧的头像是包里的只读资产，路径由包自己声明；自建这一侧过去**没有写入口**，
 * 于是目录里自建的那些永远只有一个字母块。这个文件补的是写的那一半。
 *
 * ## 三道闸都在这里，不在界面上
 *
 * 界面上那句「PNG / JPEG / WebP，不超过 512 KB」是给用户的提示。真正的约束必须在
 * 宿主：这条方法收的是界面递回来的值，而工作区目录用户自己也写得进去。
 *
 *  1. **类型白名单**，且比读那一侧**更窄**——读认 gif 与 svg（包里已有那些），
 *     写不认：一张 `.svg` 会被 webview 当文档渲染，而它的字节来自用户上传。
 *  2. **512 KB 上限，判解码之后的字节数**。base64 比原字节长三分之一，判在编码
 *     那一侧等于把上限悄悄收成 384 KB——一个没人说得出口的数。
 *  3. **标识逐段过 `isSafePathSegment`**：它要被拼成文件名，`..` 放行就写到 `avatars/` 之外去了。
 *  4. **解析之后仍要在工作区之内**（`resolveWithinWorkspace`，与读那一侧、沙箱、插件
 *     资源路由共用同一份判定）。**前三条拦不住软链**：`agents/avatars` 指向工作区外时，
 *     `mkdir` / `writeFileAtomic` / `rm` 会顺着它走出去——而 `dropSiblings` 按「同 stem
 *     不同后缀」删文件，那就不只是越界写，还是一个**越界删**原语。
 *     这一条是独立评审挖出来的：文件头当初写着「三道闸都在这里」，而那三条里没有边界。
 *
 * ## 换格式时把上一张删掉
 *
 * 档案上只有一格 `avatar`，指得动一条路径。先传 png 再传 webp，不删就会在盘上
 * 留下两张，其中一张永远没人读——而用户在「我的文件」里看得见它。
 */
import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

import { isSafePathSegment, resolveWithinWorkspace, type PathResolver } from '@topos/core';
import { writeFileAtomic } from '@topos/core/extension';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

/*
 * **收的是已经解析好的工作区，不是一个 id。** 调用点（`handleAgent` / `handleTeam`）
 * 开头就已经解析过一次了；再收一个 id 在这里解析第二次，那两次会因为
 * `selectedWorkspaceId` 的回退而指向不同的工作区——一次写在 A、一次读在 B。
 */
type Workspace = Awaited<ReturnType<ToposHost['workspaceOf']>>;

/** 允许上传的类型。**比读那一侧窄**，理由见文件头第 1 条。 */
const UPLOAD_TYPES: ReadonlyMap<string, string> = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
]);

/**
 * 单张上限。随仓 41 张头像共约 10 MB、均摊 250 KB，这里留一倍余量。
 *
 * **判的是 `>`**：正好卡在线上的那一张收得下。`>=` 会让"不超过 512 KB"这句话
 * 与实现差一个字节，而那一个字节没人说得清。
 */
const MAX_BYTES = 512 * 1024;

interface Saved {
  readonly avatar: string;
}

function extensionOf(mediaType: string): string {
  const found = UPLOAD_TYPES.get(mediaType);
  if (found === undefined) {
    throw new HostError('INVALID_PARAMS', `不支持的图片格式；请改用 PNG、JPEG 或 WebP。`, {
      rpcCode: -32602,
    });
  }
  return found;
}

function bytesOf(base64Bytes: string): Buffer {
  const bytes = Buffer.from(base64Bytes, 'base64');
  if (bytes.byteLength > MAX_BYTES) {
    throw new HostError('INVALID_PARAMS', `图片超过 512 KB，请先压缩后重试。`, { rpcCode: -32602 });
  }
  return bytes;
}

function segmentOf(value: string, label: string): string {
  if (!isSafePathSegment(value)) {
    throw new HostError('INVALID_PARAMS', `${label}不合法：${value}`, { rpcCode: -32602 });
  }
  return value;
}

/**
 * 「解析出来还在不在工作区之内」——**判定不在这里写，借的是全仓共用的那一份**
 * （`resolveWithinWorkspace`：先 realpath 逐段解析，再词法规范化，最后比边界）。
 * 读那一侧（`summon-avatar.ts`）走的是同一个函数，两处不许各写一套。
 */
function resolveWithin(root: string, relative: string, resolver: PathResolver): string {
  try {
    return resolveWithinWorkspace(root, relative, resolver);
  } catch (cause) {
    throw new HostError('INVALID_PARAMS', '头像落点指向了工作区之外。', {
      rpcCode: -32602,
      cause,
    });
  }
}

/** 同名不同后缀的那几张一并清掉；见文件头最后一节。 */
async function dropSiblings(dir: string, stem: string, keep: string): Promise<void> {
  const listed = await readdir(dir).catch(() => []);
  await Promise.all(
    listed
      .filter((name) => name !== keep && path.parse(name).name === stem)
      .map((name) => rm(path.join(dir, name), { force: true })),
  );
}

async function writeAvatar(
  workspace: Workspace,
  relativeDir: readonly string[],
  stem: string,
  ext: string,
  bytes: Buffer,
): Promise<string> {
  const filename = `${stem}${ext}`;
  const root = workspace.scope.paths.dir;
  const resolver = workspace.process.pathResolver;
  /*
   * **先建目录再解析。** `resolveWithinWorkspace` 要逐段 realpath，目录不在时解不出来；
   * 而 `mkdir` 自己不跟随软链去创建——链已经在那儿的话它直接成功，于是解析那一步
   * 立刻就能看穿它。顺序反过来会让这道闸在首次上传时形同虚设。
   */
  const dir = path.join(root, ...relativeDir);
  await mkdir(dir, { recursive: true });
  const resolvedDir = resolveWithin(root, relativeDir.join(path.sep), resolver);
  await writeFileAtomic(path.join(resolvedDir, filename), bytes);
  await dropSiblings(resolvedDir, stem, filename);
  return filename;
}

/** 自建 Agent 的头像：`<工作区>/agents/avatars/<id>.<ext>`。 */
export async function saveAgentAvatar(
  workspace: Workspace,
  id: string,
  mediaType: string,
  base64Bytes: string,
): Promise<Saved> {
  const stem = segmentOf(id, 'Agent 标识');
  const ext = extensionOf(mediaType);
  const bytes = bytesOf(base64Bytes);
  const written = await writeAvatar(workspace, ['agents', 'avatars'], stem, ext, bytes);
  /* 回的是**档案里要写的那条路径**，与包里 `avatars/expert.png` 同一种形状。 */
  return { avatar: `avatars/${written}` };
}

/** 自建小队的头像：`<工作区>/teams/<name>/avatar.<ext>`，与 `TEAM.md` 同一个目录。 */
export async function saveTeamAvatar(
  workspace: Workspace,
  name: string,
  mediaType: string,
  base64Bytes: string,
): Promise<Saved> {
  const team = segmentOf(name, '小队名称');
  const ext = extensionOf(mediaType);
  const bytes = bytesOf(base64Bytes);
  const written = await writeAvatar(
    workspace,
    [path.basename(workspace.scope.paths.teams), team],
    'avatar',
    ext,
    bytes,
  );
  return { avatar: written };
}
