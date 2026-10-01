import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { managedAvatarLocator } from '@/avatar-upload.js';

import { openWorkspace, withHost } from './support.js';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const INVALID_PARAMS = -32602;

function resultOf(reply: unknown): Record<string, unknown> {
  return (reply as { result?: Record<string, unknown> }).result ?? {};
}

function errorOf(reply: unknown): { code?: number } | undefined {
  return (reply as { error?: { code?: number } }).error;
}

async function call(host: Parameters<typeof dispatchControl>[0], params: unknown) {
  return dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'summon.avatar', params });
}

describe('读取头像引用', () => {
  it('拒绝非法的版本化与旧版对象定位符', () => {
    expect(managedAvatarLocator('avatars/topos-blob-v1-***.png')).toBeUndefined();
    expect(managedAvatarLocator('avatars/topos-blob-not-a-sha.png')).toBeUndefined();
    expect(managedAvatarLocator('avatars/plain.png')).toBeUndefined();
  });

  it('内容寻址引用可以取得原字节，媒体类型跟随扩展名', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const stored = await workspace.process.blobs.put(Buffer.from(PNG, 'base64'));
      const encoded = Buffer.from(stored.locator, 'utf16le').toString('base64url');

      const reply = await call(host, {
        workspaceId: 'w1',
        path: `agents/avatars/topos-blob-v1-${encoded}.webp`,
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

      const reply = await call(host, {
        workspaceId: 'w1',
        path: 'agents/avatars/legacy.png',
      });

      expect(errorOf(reply)).toBeUndefined();
      expect(resultOf(reply)).toEqual({ mediaType: 'image/png', bytes: PNG });
    });
  });

  it('路径穿越不能离开工作区', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);

      const reply = await call(host, {
        workspaceId: 'w1',
        path: '../../../etc/passwd',
      });

      expect(errorOf(reply)?.code).toBe(INVALID_PARAMS);
      expect(resultOf(reply).bytes).toBeUndefined();
    });
  });

  it('每段合法但最终指向工作区外的软链仍被拦截', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const outside = await mkdtemp(path.join(os.tmpdir(), 'topos-avatar-outside-'));
      try {
        await writeFile(path.join(outside, 'secret.png'), Buffer.from(PNG, 'base64'));
        const avatars = path.join(workspace.scope.paths.dir, 'agents', 'avatars');
        await mkdir(avatars, { recursive: true });
        await symlink(path.join(outside, 'secret.png'), path.join(avatars, 'leaked.png'));

        const reply = await call(host, {
          workspaceId: 'w1',
          path: 'agents/avatars/leaked.png',
        });

        expect(errorOf(reply)?.code).toBe(INVALID_PARAMS);
        expect(resultOf(reply).bytes).toBeUndefined();
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
  });
});
