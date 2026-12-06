/**
 * **会话工具访问把工具交给模型看的图随结局交给执行方。**
 *
 * 夹具是一个中性示例插件「辛」：它的运行期工具在本次装配收图时把一张图写进对象库、挂一份模型可见的
 * 图像附件；不收图时只回文字。断言落在认领者拿到的结局上：
 *
 * - 声明收图：工具看得到收图，结局带那张图的字节；
 * - 不声明：工具看不到收图，结局没有图；
 * - 图超过平台的单张上限：结局没有图，正文原样。
 */
import { describe, expect, it } from 'vitest';

import { MAX_READ_IMAGE_BYTES, type AgentConfig, type Tool, type ToolResult } from '@topos/core';
import { runContribution, type PluginIdentity } from '@topos/plugin-node-api';

import {
  ACCESS,
  SESSION,
  callOptions,
  claimed,
  toolAccessFixture,
  type ToolAccessFixture,
} from '@test/plugin-session-tools-support.js';
import { withHost } from '@test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';

const PICTURE: PluginIdentity = { id: '@fixture/picture-h', version: '0.0.1', generation: 1 };
const PICTURE_TOOL = 'runtime_h_capture';
const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const SMALL_PNG = Uint8Array.from([...PNG_HEADER, 1, 2, 3, 4]);
const LARGE_PNG = (() => {
  const bytes = new Uint8Array(MAX_READ_IMAGE_BYTES + 1);
  bytes.set(PNG_HEADER);
  return bytes;
})();

function pictureTool(bytes: Uint8Array, seen: boolean[]): Tool {
  return {
    name: PICTURE_TOOL,
    description: '示例取图工具',
    inputSchema: { type: 'object', properties: {} },
    security: { effect: 'read' },
    execute: async (_input, context): Promise<ToolResult> => {
      seen.push(context.imageInput === true);
      if (context.imageInput !== true) {
        return { ok: true, output: '不收图' };
      }
      const ref = await context.blobs.put(bytes);
      return {
        ok: true,
        output: '取到一张图',
        attachments: [{ locator: ref.locator, mediaType: 'image/png', modelVisible: true }],
      };
    },
  };
}

async function withPictureTool(fixture: ToolAccessFixture, bytes: Uint8Array) {
  const seen: boolean[] = [];
  const manifest = syntheticPluginManifest({
    id: PICTURE.id,
    key: 'picture-h',
    protocol: '1.19',
    declares: { runs: [{ id: 'main' }], runToolSessionAccess: true },
  });
  fixture.registry.beginActivation(PICTURE, manifest);
  fixture.registry.register(
    PICTURE,
    'run',
    'main',
    runContribution({
      materialize: async () => ({}),
      attach: async ({ config }) => ({
        config: {
          ...config,
          toolExtensions: [...(config.toolExtensions ?? []), () => [pictureTool(bytes, seen)]],
        } satisfies Partial<AgentConfig>,
        close: () => undefined,
      }),
    }),
  );
  await fixture.registry.completeActivation(PICTURE);
  return {
    seen,
    options: {
      pluginContributions: fixture.registry,
      pluginCatalog: [...fixture.catalog, ...syntheticPluginCatalog([manifest])],
    },
  };
}

describe('会话工具访问的图像结果', () => {
  it('声明收图：工具按收图装配，结局随附那张图的字节', async () => {
    const fixture = await toolAccessFixture({ provider: false });
    const { seen, options } = await withPictureTool(fixture, SMALL_PNG);
    await withHost(async (host) => {
      const access = (await claimed(host, fixture)).tools(SESSION, { ...ACCESS, imageInput: true });

      const outcome = await access.call(PICTURE_TOOL, {}, callOptions('native-1'));

      expect(seen).toEqual([true]);
      expect(outcome.status).toBe('ok');
      expect(outcome.images).toEqual([
        { mediaType: 'image/png', base64: Buffer.from(SMALL_PNG).toString('base64') },
      ]);
    }, options);
  });

  it('不声明收图：工具看不到收图，结局没有图', async () => {
    const fixture = await toolAccessFixture({ provider: false });
    const { seen, options } = await withPictureTool(fixture, SMALL_PNG);
    await withHost(async (host) => {
      const access = (await claimed(host, fixture)).tools(SESSION, ACCESS);

      const outcome = await access.call(PICTURE_TOOL, {}, callOptions('native-1'));

      expect(seen).toEqual([false]);
      expect(outcome.status).toBe('ok');
      expect(outcome.images).toBeUndefined();
    }, options);
  });

  it('图超过单张上限：结局没有图，工具的正文原样交还', async () => {
    const fixture = await toolAccessFixture({ provider: false });
    const { seen, options } = await withPictureTool(fixture, LARGE_PNG);
    await withHost(async (host) => {
      const access = (await claimed(host, fixture)).tools(SESSION, { ...ACCESS, imageInput: true });

      const outcome = await access.call(PICTURE_TOOL, {}, callOptions('native-1'));

      expect(seen).toEqual([true]);
      expect(outcome.result.output).toBe('取到一张图');
      expect(outcome.images ?? []).toEqual([]);
    }, options);
  });
});
