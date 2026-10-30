/**
 * 生成的图经插件间 control 调用交给资料库（`library.publish-file`），由资料库发出带文件块的
 * 发布帧——那是「本轮产物」唯一的数据来源，平台不为本包开分支。
 *
 * 资料库是**可选依赖**：清单不声明，对等调用在平台侧就被拒（`PLUGIN_PEER_UNDECLARED`）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { PluginPeerAccess } from '@topos/plugin-node-api';

import { FILE_LIBRARY_PLUGIN_ID, createImageDelivery } from '@/delivery.js';

const MANIFEST = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
  readonly toposPlugin: {
    readonly capability: {
      readonly dependencies: readonly { readonly id: string; readonly required: boolean }[];
      readonly requires: readonly string[];
    };
  };
};

const FILE = {
  name: 'cat.png',
  at: 'out/cat.png',
  path: '/ws/out/cat.png',
  mediaType: 'image/png',
  content: new Uint8Array([1, 2, 3]),
};

const ORIGIN = { workspaceId: 'w1', sessionId: 's1', runId: 'r1' };

function fakePeers(result: unknown) {
  const calls: { target: string; method: string; params: unknown }[] = [];
  const peers: PluginPeerAccess = {
    async call<T>(target: string, method: string, params?: Readonly<Record<string, unknown>>) {
      calls.push({ target, method, params });
      return result as T;
    },
  };
  return { calls, peers };
}

describe('交给资料库', () => {
  it('按资料库的 control 契约发布那份字节，并交回它造好的帧', async () => {
    const frame = { type: '$unknown', unknownType: 'plugin.p_x.published', payload: {} };
    const { calls, peers } = fakePeers({ id: 'a1', frames: [frame, { no: 'type' }] });

    const frames = await createImageDelivery(peers, ORIGIN)(FILE);

    expect(calls).toEqual([
      {
        target: FILE_LIBRARY_PLUGIN_ID,
        method: 'library.publish-file',
        params: {
          ...ORIGIN,
          name: 'cat.png',
          sourcePath: '/ws/out/cat.png',
          tool: 'image_generate',
          content: Buffer.from(FILE.content).toString('base64'),
        },
      },
    ]);
    expect(frames).toEqual([frame]);
  });

  it('资料库是可选依赖：清单声明了它，但不进 requires', () => {
    const capability = MANIFEST.toposPlugin.capability;
    expect(capability.dependencies).toContainEqual(
      expect.objectContaining({ id: FILE_LIBRARY_PLUGIN_ID, required: false }),
    );
    expect(capability.requires).not.toContain(FILE_LIBRARY_PLUGIN_ID);
  });
});
