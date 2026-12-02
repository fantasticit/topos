import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
const PLUGIN_ROOT = path.join(ROOT, 'packages/topos-plugin-local-engines');

async function declaredControls(): Promise<readonly string[]> {
  const manifest = JSON.parse(await readFile(path.join(PLUGIN_ROOT, 'package.json'), 'utf8')) as {
    readonly toposPlugin: { readonly declares: { readonly controls: readonly string[] } };
  };
  return manifest.toposPlugin.declares.controls;
}

describe('本机编程助手插件 control 所有权', () => {
  it('Host 源码树不声明本插件清单里的任何 control', async () => {
    const methods = await declaredControls();
    expect(methods.length).toBeGreaterThan(0);
    const hostSource = path.join(ROOT, 'packages/topos-host/src');
    const files = (await readdir(hostSource, { recursive: true })).filter((file) =>
      file.endsWith('.ts'),
    );
    expect(files.length).toBeGreaterThan(100);
    const sources = await Promise.all(
      files.map((file) => readFile(path.join(hostSource, file), 'utf8')),
    );
    for (const method of methods) {
      expect(sources.filter((source) => source.includes(`'${method}'`))).toEqual([]);
    }
  });

  it('本插件界面只经平台的本插件 control 调用这些方法，不直接点名宿主', async () => {
    const methods = await declaredControls();
    const source = await readFile(path.join(PLUGIN_ROOT, 'src/surface/data/port.ts'), 'utf8');
    expect(source).not.toMatch(/\bbridge\.call\(/u);
    for (const method of methods) {
      expect(source).not.toMatch(new RegExp(`\\bcall\\(['"]${method}['"]`));
    }
  });
});
