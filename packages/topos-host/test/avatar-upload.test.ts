import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { saveAgentAvatar, saveTeamAvatar } from '@/avatar-upload.js';

import { openWorkspace, withHost } from './support.js';

/** 一张最小的合法 PNG（1×1，透明）。 */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function resultOf(reply: unknown): Record<string, unknown> {
  return (reply as { result?: Record<string, unknown> }).result ?? {};
}

function errorOf(reply: unknown): { code?: number } | undefined {
  return (reply as { error?: { code?: number } }).error;
}

/**
 * **拒收要判成「参数不合法」这一档，而不是"抛了就算"。**
 *
 * `toBeDefined()` 挡不住一个因为别的原因失败的实现——目录建不出来、工作区找不到，
 * 都会让那条断言绿着。判 JSON-RPC 的 `-32602` 才说得出"是这条入参被拒了"。
 */
const INVALID_PARAMS = -32602;

/** 这个工作区的头像目录里落下了什么。拒收的那几条要验的是**一个字节都没落**。 */
async function avatarsIn(workspace: { scope: { paths: { dir: string } } }): Promise<string[]> {
  return readdir(path.join(workspace.scope.paths.dir, 'agents', 'avatars')).catch(() => []);
}

async function saveAvatar(
  host: Parameters<typeof dispatchControl>[0],
  target: 'agent' | 'team',
  params: Record<string, string>,
) {
  try {
    const workspace = await host.workspaceOf(params.workspaceId!);
    const result =
      target === 'agent'
        ? await saveAgentAvatar(workspace, params.id!, params.mediaType!, params.bytes!)
        : await saveTeamAvatar(workspace, params.name!, params.mediaType!, params.bytes!);
    return { result };
  } catch (reason) {
    return { error: { code: (reason as { rpcCode?: number }).rpcCode } };
  }
}

async function call(host: Parameters<typeof dispatchControl>[0], method: string, params: unknown) {
  return dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
}

/**
 * **头像上传的三道闸都在宿主这一侧**（`topos-agent-identity` D4）。
 *
 * 界面上那句「PNG / JPEG / WebP，不超过 512 KB」是给用户的提示，不是约束：
 * 工作区目录用户自己也写得进去，而这条方法收的是界面递回来的值。所以类型白名单、
 * 大小上限、标识合法性三样都判在这里，用例也判在这里。
 */
describe('头像上传', () => {
  it('进入内容寻址对象库，回给调用方的是兼容既有配置的相对引用', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');

      const reply = await saveAvatar(host, 'agent', {
        workspaceId: 'w1',
        id: 'backend-architect',
        mediaType: 'image/png',
        bytes: PNG,
      });

      expect(errorOf(reply)).toBeUndefined();
      expect(resultOf(reply).avatar).toMatch(/^avatars\/topos-blob-v1-[A-Za-z0-9_-]+\.png$/u);
      expect(await avatarsIn(workspace)).toEqual([]);
    });
  });

  it('换一种格式不会在工作区头像目录留下文件', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await saveAvatar(host, 'agent', {
        workspaceId: 'w1',
        id: 'backend-architect',
        mediaType: 'image/png',
        bytes: PNG,
      });

      await saveAvatar(host, 'agent', {
        workspaceId: 'w1',
        id: 'backend-architect',
        mediaType: 'image/webp',
        bytes: PNG,
      });

      expect(await avatarsIn(workspace)).toEqual([]);
    });
  });

  /*
   * gif 与 svg 读那一侧是认的（包里已有那些），写这一侧刻意不认：
   * 一张 `.svg` 会被 webview 当文档渲染，而这些字节来自用户上传。
   */
  it('白名单之外的类型一律拒收，盘上一个字节都不落', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');

      for (const mediaType of ['image/svg+xml', 'text/html', 'image/gif']) {
        const reply = await saveAvatar(host, 'agent', {
          workspaceId: 'w1',
          id: 'x',
          mediaType,
          bytes: PNG,
        });
        expect(errorOf(reply)?.code, mediaType).toBe(INVALID_PARAMS);
      }
      expect(await avatarsIn(workspace)).toEqual([]);
    });
  });

  it('超过 512 KB 拒收，且判的是解码之后的字节数', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      /* base64 比原字节长三分之一：判在编码那一侧会把上限悄悄收紧到 384 KB。 */
      const tooBig = Buffer.alloc(512 * 1024 + 1).toString('base64');

      const reply = await saveAvatar(host, 'agent', {
        workspaceId: 'w1',
        id: 'x',
        mediaType: 'image/png',
        bytes: tooBig,
      });

      expect(errorOf(reply)?.code).toBe(INVALID_PARAMS);
      expect(await avatarsIn(await host.workspaceOf('w1'))).toEqual([]);
      /* 正好卡在线上的那一张收得下——上限判成 `>=` 会让这一条红。 */
      const justFits = Buffer.alloc(512 * 1024).toString('base64');
      expect(
        errorOf(
          await saveAvatar(host, 'agent', {
            workspaceId: 'w1',
            id: 'x',
            mediaType: 'image/png',
            bytes: justFits,
          }),
        ),
      ).toBeUndefined();
    });
  });

  it('标识带路径分隔符时拒收，工作区里一个文件都没多出来', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const before = await readdir(workspace.scope.paths.dir).catch(() => []);

      for (const id of ['../escape', 'a/b', '..']) {
        const reply = await saveAvatar(host, 'agent', {
          workspaceId: 'w1',
          id,
          mediaType: 'image/png',
          bytes: PNG,
        });
        expect(errorOf(reply)?.code, id).toBe(INVALID_PARAMS);
      }
      /* 逐段检查漏掉的话，`../escape` 会在工作区目录的上一层落下一个文件。 */
      expect(await readdir(workspace.scope.paths.dir).catch(() => [])).toEqual(before);
      expect(await avatarsIn(workspace)).toEqual([]);
    });
  });

  /**
   * 独立评审证明路径式预检关不死检查与写入之间的换链窗口。上传改走 BlobStore 后，
   * 工作区目录不再是写入目标；这两条用例专门守住“既不越界写、也不越界删”。
   */
  it('头像目录是指向工作区外的软链时，一个字节都不写出去', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const outside = await mkdtemp(path.join(os.tmpdir(), 'topos-avatar-escape-'));
      await writeFile(path.join(outside, 'id_rsa'), 'SECRET');
      const agents = path.join(workspace.scope.paths.dir, 'agents');
      await mkdir(agents, { recursive: true });
      await symlink(outside, path.join(agents, 'avatars'));

      const reply = await saveAvatar(host, 'agent', {
        workspaceId: 'w1',
        id: 'id_rsa',
        mediaType: 'image/png',
        bytes: PNG,
      });

      expect(errorOf(reply)).toBeUndefined();
      /* 越界写：链目标里不许多出文件。 */
      expect(await readdir(outside)).toEqual(['id_rsa']);
      /* 越界删：同 stem 的那个文件必须原封不动。 */
      expect(await readFile(path.join(outside, 'id_rsa'), 'utf8')).toBe('SECRET');
      await rm(outside, { recursive: true, force: true });
    });
  });

  it('头像目录的既有上级是外部软链时，不在链目标里创建下级目录', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const outside = await mkdtemp(path.join(os.tmpdir(), 'topos-avatar-parent-'));
      await symlink(outside, path.join(workspace.scope.paths.dir, 'agents'));

      const reply = await saveAvatar(host, 'agent', {
        workspaceId: 'w1',
        id: 'backend',
        mediaType: 'image/png',
        bytes: PNG,
      });

      expect(errorOf(reply)).toBeUndefined();
      expect(await readdir(outside)).toEqual([]);
      await rm(outside, { recursive: true, force: true });
    });
  });

  it('小队那一侧同样返回内容寻址引用', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const reply = await saveAvatar(host, 'team', {
        workspaceId: 'w1',
        name: 'delivery-squad',
        mediaType: 'image/png',
        bytes: PNG,
      });

      expect(errorOf(reply)).toBeUndefined();
      expect(resultOf(reply).avatar).toMatch(/^topos-blob-v1-[A-Za-z0-9_-]+\.png$/u);
    });
  });

  it('上传之后取得回来，媒体类型跟着走', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const uploaded = await saveAvatar(host, 'agent', {
        workspaceId: 'w1',
        id: 'backend-architect',
        mediaType: 'image/webp',
        bytes: PNG,
      });

      const reply = await call(host, 'summon.avatar', {
        workspaceId: 'w1',
        path: `agents/${String(resultOf(uploaded).avatar)}`,
      });

      expect(errorOf(reply)).toBeUndefined();
      expect(resultOf(reply)).toMatchObject({ mediaType: 'image/webp', bytes: PNG });
    });
  });

  it('存量工作区里的普通头像仍按相对路径读取', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const avatar = path.join(workspace.scope.paths.dir, 'agents', 'avatars', 'legacy.png');
      await mkdir(path.dirname(avatar), { recursive: true });
      await writeFile(avatar, Buffer.from(PNG, 'base64'));

      const reply = await call(host, 'summon.avatar', {
        workspaceId: 'w1',
        path: 'agents/avatars/legacy.png',
      });

      expect(errorOf(reply)).toBeUndefined();
      expect(resultOf(reply)).toEqual({ mediaType: 'image/png', bytes: PNG });
    });
  });

  it('取工作区头像时，写成 ../ 的路径走不通', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);

      const reply = await call(host, 'summon.avatar', {
        workspaceId: 'w1',
        path: '../../../etc/passwd',
      });

      expect(errorOf(reply)?.code).toBe(INVALID_PARAMS);
      expect(resultOf(reply).bytes).toBeUndefined();
    });
  });

  /*
   * **软链那一条单独守。** 上面那条用 `../` 越界，逐段 `isSafePathSegment` 在第一关
   * 就拦下了——它连边界判定那一句都走不到。**变异检验当场量出来的**：把
   * `resolveWithinWorkspace` 换成一句 `path.join`，上面那条照样绿。
   *
   * 真正只有边界判定拦得住的是这个形状：**每一段都合法，解析之后却在工作区之外**。
   * 工作区目录是用户与模型都写得进去的，造一条这样的链不需要任何特权。
   */
  it('取工作区头像时，指向工作区外的软链被拦下', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const outside = await mkdtemp(path.join(os.tmpdir(), 'topos-avatar-outside-'));
      await writeFile(path.join(outside, 'secret.png'), Buffer.from(PNG, 'base64'));
      const avatars = path.join(workspace.scope.paths.dir, 'agents', 'avatars');
      await mkdir(avatars, { recursive: true });
      await symlink(path.join(outside, 'secret.png'), path.join(avatars, 'leaked.png'));

      const reply = await call(host, 'summon.avatar', {
        workspaceId: 'w1',
        path: 'agents/avatars/leaked.png',
      });

      expect(errorOf(reply)?.code).toBe(INVALID_PARAMS);
      /* 真泄露时这里会是那张图的 base64——"有没有回字节"才是这条要守的。 */
      expect(resultOf(reply).bytes).toBeUndefined();
      await rm(outside, { recursive: true, force: true });
    });
  });
});
