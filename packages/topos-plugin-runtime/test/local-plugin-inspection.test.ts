import { mkdir, mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { inspectLocalPlugin } from '@/local-plugin-inspection.js';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'topos-inspect-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function fixture(options: Record<string, unknown> = {}) {
  await mkdir(root, { recursive: true });
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: '@fixture/extension',
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'plugin.mjs' },
        capability: {
          key: 'fixture-extension',
          title: '示例插件甲',
          description: '本地检查夹具',
          defaultEnabled: false,
          dependencies: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
        ...options,
      },
    }),
  );
  await writeFile(path.join(root, 'plugin.mjs'), 'throw new Error("不应执行");');
}

describe('本地插件只读检查', () => {
  it('拒收缺失的传递生产依赖，补齐包内闭包后才通过', async () => {
    await fixture();
    const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    await writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({ ...pkg, dependencies: { 'fixture-a': '^1.0.0' } }),
    );
    const dep = path.join(root, 'node_modules', 'fixture-a');
    await mkdir(dep, { recursive: true });
    await writeFile(
      path.join(dep, 'package.json'),
      JSON.stringify({
        name: 'fixture-a',
        version: '1.0.0',
        dependencies: { 'fixture-b': '^1.0.0' },
      }),
    );
    await expect(inspectLocalPlugin(root, [])).rejects.toThrow();
    await mkdir(path.join(root, 'node_modules', 'fixture-b'));
    await writeFile(
      path.join(root, 'node_modules', 'fixture-b', 'package.json'),
      JSON.stringify({ name: 'fixture-b', version: '1.0.0' }),
    );
    expect((await inspectLocalPlugin(root, [])).blockingIssues).toEqual([]);
  });

  it('大小限制在读取巨大文件前生效，目标系统不匹配时拒收', async () => {
    await fixture();
    const large = path.join(root, 'large');
    await writeFile(large, '');
    await truncate(large, 257 * 1024 ** 2);
    await expect(inspectLocalPlugin(root, [])).rejects.toThrow();
    await rm(large);
    const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    await writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({ ...pkg, os: [`!${process.platform}`] }),
    );
    await expect(inspectLocalPlugin(root, [])).rejects.toThrow();
  });
  it('检查整包而不执行入口，并返回真实摘要', async () => {
    await fixture();
    const result = await inspectLocalPlugin(root, []);
    expect(result.manifest.id).toBe('@fixture/extension');
    expect(result.digest).toMatch(/^sha256:[a-f0-9]{64}$/u);
    expect(result.blockingIssues).toEqual([]);
    await writeFile(path.join(root, 'plugin.mjs'), 'throw new Error("内容已变更");');
    expect((await inspectLocalPlugin(root, [])).digest).not.toBe(result.digest);
  });

  it('拒绝符号链接和缺失入口', async () => {
    await fixture();
    await symlink(path.join(root, 'package.json'), path.join(root, 'linked'));
    await expect(inspectLocalPlugin(root, [])).rejects.toThrow();
    await rm(path.join(root, 'linked'));
    await rm(path.join(root, 'plugin.mjs'));
    await expect(inspectLocalPlugin(root, [])).rejects.toThrow();
  });

  it('必需依赖阻止安装，可选依赖只报告影响', async () => {
    for (const required of [true, false]) {
      await fixture({
        capability: {
          key: 'fixture-extension',
          title: '示例插件甲',
          description: '依赖检查',
          defaultEnabled: false,
          modelSlots: [],
          dependencies: [{ id: '@fixture/base', range: '^1.0.0', required }],
        },
      });
      const result = await inspectLocalPlugin(root, []);
      expect(result.blockingIssues.length).toBe(required ? 1 : 0);
      expect(result.optionalIssues.length).toBe(required ? 0 : 1);
    }
  });

  it('保留本地资格限制与协议主版本拒收', async () => {
    await fixture({ protocol: '999.0' });
    expect((await inspectLocalPlugin(root, [])).blockingIssues).toContain(
      'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED',
    );
    await fixture({
      runtime: {
        entry: 'plugin.mjs',
        nativeCapabilities: [
          { id: 'process', version: 1, requestId: 'fixture-native', executables: [] },
        ],
      },
    });
    expect((await inspectLocalPlugin(root, [])).blockingIssues).toContain(
      'PLUGIN_NATIVE_CAPABILITY_UNAVAILABLE',
    );
  });
});
