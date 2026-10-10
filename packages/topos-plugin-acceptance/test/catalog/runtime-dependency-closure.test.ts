import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

/**
 * 插件的界面由各自的 surface 构建产物自带，Node 后台只加载 `runtime.entry` 的闭包。
 * 浏览器依赖一旦进入后台依赖闭包，发行目录与每次 staging 都要复制并摘要数万个文件。
 */
const BROWSER_ONLY = ['antd', '@ant-design/icons', '@phosphor-icons/react', '@topos/ui'];

/**
 * 测试进程里的 import 会被别名改道回源码，证明不了铺好的闭包够用；
 * 必须让一个干净的 Node 进程只凭目录里的文件解析入口。
 */
async function importsInPlainNode(entry: string): Promise<string> {
  const { NODE_OPTIONS, NODE_PATH, ...env } = process.env;
  void NODE_OPTIONS;
  void NODE_PATH;
  const script = `const m = await import(${JSON.stringify(entry)});
    process.stdout.write(typeof (m.default ?? m).activate);`;
  const result = await promisify(execFile)(
    process.execPath,
    ['--input-type=module', '-e', script],
    { cwd: path.dirname(entry), env, windowsHide: true, timeout: 20_000 },
  );
  return result.stdout;
}

describe('官方插件的后台依赖闭包', () => {
  it.each([
    ['@topos/plugin-artifact', [] as string[]],
    ['@topos/plugin-memory', ['@topos/plugin-work']],
  ])('%s 铺入目录后可由纯 Node 加载，且后台目录不携带浏览器依赖', async (owner, peers) => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set([owner, ...peers]));
    try {
      const entry = plugins.host.catalog.find((one) => one.manifest.id === owner);
      expect(entry?.state).toBe('active');
      const runtimeEntry = path.resolve(
        plugins.root,
        entry?.packageRoot ?? '',
        entry?.manifest.runtime.entry ?? '',
      );
      expect(await importsInPlainNode(runtimeEntry)).toBe('function');
      const runtimeRoot = path.join(plugins.root, 'node_modules');
      expect(BROWSER_ONLY.filter((name) => existsSync(path.join(runtimeRoot, name)))).toEqual([]);
    } finally {
      await plugins.dispose();
    }
  });
});
