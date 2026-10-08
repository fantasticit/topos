/**
 * 外部 Agent 文件入库的调用半边（硬切 C3a）：只经插件间调用到资料库插件，缺席即明确降级。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { PluginPeerAccess } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  EXTERNAL_FILE_SOURCE,
  ExternalFileLibraryUnavailableError,
  FILE_LIBRARY_PLUGIN_ID,
  createExternalFileLibrary,
} from '@/file-library.js';

function peersReturning(result: unknown) {
  const call = vi.fn(async () => result);
  return { call, peers: { call } as unknown as PluginPeerAccess };
}

function rejection(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

describe('经插件间调用入库', () => {
  it('publish 把字节以 base64 交给资料库插件，并带上本插件的来源名与所属轮次', async () => {
    const frame = { type: '$unknown', unknownType: 'plugin.x.published', payload: {} };
    const { call, peers } = peersReturning({ id: 'a1', supersedes: 'a0', frames: [frame] });

    const published = await createExternalFileLibrary(peers).publish({
      workspaceId: 'w',
      sessionId: 's',
      runId: 'turn-1',
      name: 'a.md',
      sourcePath: '/p/a.md',
      content: Buffer.from('正文'),
      workItemId: 'wi',
    });

    expect(call).toHaveBeenCalledWith(FILE_LIBRARY_PLUGIN_ID, 'library.publish-file', {
      workspaceId: 'w',
      sessionId: 's',
      runId: 'turn-1',
      name: 'a.md',
      sourcePath: '/p/a.md',
      tool: EXTERNAL_FILE_SOURCE,
      content: Buffer.from('正文').toString('base64'),
      workItemId: 'wi',
    });
    expect(published).toEqual({ id: 'a1', supersedes: 'a0', frames: [frame] });
  });

  it('restoreVersions 把日志里记过的帧原样交过去，只收回对方给的帧', async () => {
    const recorded = [{ type: 'notice', level: 'info', message: 'x' }] as const;
    const { call, peers } = peersReturning({ frames: [{ type: 'notice', level: 'info' }, 7] });

    const frames = await createExternalFileLibrary(peers).restoreVersions({
      workspaceId: 'w',
      sessionId: 's',
      recorded,
    });

    expect(call).toHaveBeenCalledWith(FILE_LIBRARY_PLUGIN_ID, 'library.restore-versions', {
      workspaceId: 'w',
      sessionId: 's',
      tool: EXTERNAL_FILE_SOURCE,
      recorded: [...recorded],
    });
    expect(frames).toEqual([{ type: 'notice', level: 'info' }]);
  });

  it('fetchReference 解回字节，并把上限交给资料库判断', async () => {
    const { call, peers } = peersReturning({
      name: 'a.md',
      content: Buffer.from('引用').toString('base64'),
    });

    const fetched = await createExternalFileLibrary(peers).fetchReference({
      workspaceId: 'w',
      id: 'a1',
      maxBytes: 64,
    });

    expect(call).toHaveBeenCalledWith(FILE_LIBRARY_PLUGIN_ID, 'library.fetch-reference', {
      workspaceId: 'w',
      id: 'a1',
      maxBytes: 64,
    });
    expect(fetched.name).toBe('a.md');
    expect(Buffer.from(fetched.content).toString()).toBe('引用');
  });
});

describe('资料库插件缺席时明确降级', () => {
  it('宿主没签发端口：一律以可识别的不可用错误失败', async () => {
    await expect(
      createExternalFileLibrary(undefined).fetchReference({
        workspaceId: 'w',
        id: 'a',
        maxBytes: 1,
      }),
    ).rejects.toBeInstanceOf(ExternalFileLibraryUnavailableError);
  });

  it.each(['PLUGIN_PEER_UNDECLARED', 'PLUGIN_PEER_UNAVAILABLE'])(
    '平台拒绝（%s）折成不可用错误，原因保留',
    async (code) => {
      const peers = { call: vi.fn(async () => Promise.reject(rejection(code))) };
      const failure = await createExternalFileLibrary(peers as unknown as PluginPeerAccess)
        .restoreVersions({ workspaceId: 'w', sessionId: 's', recorded: [] })
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(ExternalFileLibraryUnavailableError);
      expect((failure as Error).cause).toMatchObject({ code });
    },
  );

  it('资料库自己的业务错误原样抛出，不冒充不可用', async () => {
    const peers = {
      call: vi.fn(async () => Promise.reject(rejection('LIBRARY_REFERENCE_TOO_LARGE'))),
    };

    await expect(
      createExternalFileLibrary(peers as unknown as PluginPeerAccess).fetchReference({
        workspaceId: 'w',
        id: 'a',
        maxBytes: 1,
      }),
    ).rejects.toMatchObject({ code: 'LIBRARY_REFERENCE_TOO_LARGE' });
  });
});

describe('清单声明', () => {
  it('资料库插件是可选依赖：未声明即被平台 fail-closed，声明了也不强制安装', () => {
    const manifest = JSON.parse(
      readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'),
    ) as {
      toposPlugin: {
        capability: {
          dependencies: readonly { id: string; required: boolean }[];
          requires: readonly string[];
        };
      };
    };

    expect(manifest.toposPlugin.capability.dependencies).toContainEqual(
      expect.objectContaining({ id: FILE_LIBRARY_PLUGIN_ID, required: false }),
    );
    expect(manifest.toposPlugin.capability.requires).not.toContain(FILE_LIBRARY_PLUGIN_ID);
  });
});
