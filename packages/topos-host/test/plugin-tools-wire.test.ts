/**
 * 插件的工具**真的进了模型的工具表**，且调用真的落到那个进程上。
 *
 * 这是插件面此前最大的那个洞：`PLUGIN_CONTRIBUTIONS` 里有 `tools`，而装配层没有
 * 任何一槽来自插件——插件贡献的工具进不了模型的工具表，装了等于没装。
 *
 * 三条：**启用了才装**（用户没点头就不该多一个工具）、名字取自清单、
 * 凭据只给自带的那个插件（第三方拿不到模型密钥）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { pluginEnvFor, pluginToolsOf } from '@/plugin-tools.js';
import { discoverPlugins } from '@/plugins.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function emptyUserDir(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-plugin-wire-'));
  roots.push(root);
  return root;
}

/** 插件进程要穿沙箱（本轮加的 fail-closed）；这里只关心"裹过就放行"。 */
const SANDBOX = {
  confine: (argv: readonly string[]) => ({ argv: ['/sandbox', '--', ...argv] }),
} as never;

const RUNNER = {
  run: async () => ({
    exitCode: 0,
    stdout: '{"ok":true,"output":"看完了"}\n',
    stderr: '',
    timedOut: false,
    outputTruncated: false,
  }),
};

describe('插件工具进工具表', () => {
  it('没启用就一个都不装——用户没点头不该多一个工具', async () => {
    const found = await discoverPlugins(emptyUserDir(), new Set());

    expect(pluginToolsOf(found, { runner: RUNNER, cwd: '/ws', env: {}, sandbox: SANDBOX })).toEqual(
      [],
    );
  });

  it('启用之后，清单里声明的工具出现在表里', async () => {
    const found = await discoverPlugins(emptyUserDir(), new Set(['@topos/plugin-vision']));

    const tools = pluginToolsOf(found, { runner: RUNNER, cwd: '/ws', env: {}, sandbox: SANDBOX });

    expect(tools.map((tool) => tool.name)).toEqual(['image_describe']);
  });

  it('调用落到那个进程上，结果原样回来', async () => {
    const found = await discoverPlugins(emptyUserDir(), new Set(['@topos/plugin-vision']));
    const [tool] = pluginToolsOf(found, { runner: RUNNER, cwd: '/ws', env: {}, sandbox: SANDBOX });

    const result = await tool!.execute({ path: 'uploads/a.png' }, {} as never);

    expect([result.ok, result.output]).toEqual([true, '看完了']);
  });

  it('凭据只给自带的那个插件——第三方拿不到模型密钥', () => {
    const vision = { profile: { baseUrl: 'http://127.0.0.1:1/v1', model: 'vl' }, apiKey: 'sk-x' };

    const bundled = pluginEnvFor('@topos/plugin-vision', { PATH: '/usr/bin' }, vision as never);
    const third = pluginEnvFor('@me/other', { PATH: '/usr/bin' }, vision as never);

    expect(bundled.TOPOS_VISION_API_KEY).toBe('sk-x');
    expect(Object.keys(third)).toEqual(['PATH']);
  });

  it('没配视觉模型时自带插件也不拿到凭据键', () => {
    const env = pluginEnvFor('@topos/plugin-vision', { PATH: '/usr/bin' }, undefined);

    expect(Object.keys(env)).toEqual(['PATH']);
  });
});
