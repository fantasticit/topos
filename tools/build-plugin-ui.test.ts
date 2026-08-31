import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';

const exec = promisify(execFile);
const repository = path.resolve(import.meta.dirname, '..');
const builder = path.join(repository, 'tools/build-plugin-ui.mjs');
const sdk = path.join(repository, 'packages/topos-ui-extension');
const runtimeUrl = pathToFileURL(path.join(sdk, 'dist/shared-runtime.js')).href;

it('并发解析的两个消费者要求不同React版本时拒绝构建', async () => {
  await fixture(async (root) => {
    for (const [consumer, version] of [
      ['left', '19.2.8'],
      ['right', '19.2.9'],
    ]) {
      const source = path.join(root, 'src/ui', consumer!);
      const dependency = path.join(source, 'node_modules/react');
      await mkdir(dependency, { recursive: true });
      await writeFile(
        path.join(dependency, 'package.json'),
        JSON.stringify({ name: 'react', version, main: 'index.cjs' }),
      );
      await writeFile(path.join(dependency, 'index.cjs'), 'exports.useState = () => 1;');
      await writeFile(path.join(source, 'index.js'), "export {useState} from 'react';");
    }
    await writeFile(
      path.join(root, 'src/ui/index.js'),
      "export {useState as left} from './left/index.js'; export {useState as right} from './right/index.js';",
    );
    await expect(exec(process.execPath, [builder, root])).rejects.toThrow(/统一依赖版本/u);
  });
});

it('真实React完整命名空间可在生产宿主加载，不要求开发专用导出', async () => {
  await fixture(async (root) => {
    const require = createRequire(path.join(repository, 'packages/topos-app/package.json'));
    const reactRoot = path.dirname(require.resolve('react/package.json'));
    await rm(path.join(root, 'node_modules/react'), { recursive: true, force: true });
    await symlink(reactRoot, path.join(root, 'node_modules/react'));
    await writeFile(
      path.join(root, 'src/ui/index.js'),
      "import * as React from 'react'; export const namespace = React;",
    );
    await exec(process.execPath, [builder, root]);
    const script = `import { installSharedUiRuntime } from ${JSON.stringify(runtimeUrl)};
      import React from ${JSON.stringify(pathToFileURL(path.join(reactRoot, 'index.js')).href)};
      installSharedUiRuntime({react:{version:React.version,exports:{...React,default:React}}});
      const plugin = await import(${JSON.stringify(pathToFileURL(path.join(root, 'dist/ui/bundle.js')).href)});
      console.log(JSON.stringify({same:plugin.namespace.useState===React.useState,extra:Object.keys(plugin.namespace).filter(key=>key!=='default' && !(key in React))}));`;
    const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, NODE_ENV: 'production' },
    });
    expect(JSON.parse(stdout)).toEqual({ same: true, extra: [] });
  });
});

async function fixture(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-shared-ui-'));
  try {
    await mkdir(path.join(root, 'src/ui'), { recursive: true });
    await mkdir(path.join(root, 'node_modules/react'), { recursive: true });
    await mkdir(path.join(root, 'node_modules/@topos'), { recursive: true });
    await symlink(sdk, path.join(root, 'node_modules/@topos/ui-extension'));
    await writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'fixture-ui',
        type: 'module',
        toposKernel: { registers: { ui: ['dist/ui/bundle.js'] } },
      }),
    );
    await writeFile(
      path.join(root, 'node_modules/react/package.json'),
      JSON.stringify({ name: 'react', version: '19.2.8', main: 'index.cjs' }),
    );
    await writeFile(
      path.join(root, 'node_modules/react/index.cjs'),
      'exports.useState = () => 7; exports.unusedExport = () => 9;',
    );
    await writeFile(
      path.join(root, 'src/ui/index.js'),
      "import { useState } from 'react'; export const owner = 'fixture-ui'; export const reactHook = useState; export function activateUi() { return useState(); }",
    );
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

it('真实构建产物使用宿主公共依赖身份，安装目录无node_modules仍可求值', async () => {
  await fixture(async (root) => {
    await exec(process.execPath, [builder, root]);
    await rm(path.join(root, 'node_modules'), { recursive: true, force: true });
    const script = `import { installSharedUiRuntime } from ${JSON.stringify(runtimeUrl)};
      const useState = () => 42;
      installSharedUiRuntime({react:{version:'19.2.8',exports:{useState}}});
      const plugin = await import(${JSON.stringify(pathToFileURL(path.join(root, 'dist/ui/bundle.js')).href)});
      console.log(JSON.stringify({same:plugin.reactHook === useState, value:plugin.activateUi()}));`;
    const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', script]);
    expect(JSON.parse(stdout)).toEqual({ same: true, value: 42 });
    expect(await readFile(path.join(root, 'dist/ui/bundle.css'), 'utf8')).toBe('');
  });
});

it.each([
  '',
  "installSharedUiRuntime({react:{version:'19.2.9',exports:{useState:()=>42}}});",
  "installSharedUiRuntime({react:{version:'19.2.8',exports:{}}});",
  'Object.defineProperty(globalThis, Symbol.for(SHARED_UI_RUNTIME_SYMBOL), {value:{abi:2,modules:{}},configurable:true});',
])('共享依赖校验失败时在插件顶层代码执行前拒绝求值：%s', async (setup) => {
  await fixture(async (root) => {
    await writeFile(
      path.join(root, 'src/ui/index.js'),
      "import { useState } from 'react'; globalThis.fixtureEvaluated = true; export function activateUi() { return useState(); }",
    );
    await exec(process.execPath, [builder, root]);
    const script = `import { installSharedUiRuntime, SHARED_UI_RUNTIME_SYMBOL } from ${JSON.stringify(runtimeUrl)};
      ${setup}
      let rejected = false;
      try { await import(${JSON.stringify(pathToFileURL(path.join(root, 'dist/ui/bundle.js')).href)}); } catch { rejected = true; }
      console.log(JSON.stringify({rejected, evaluated:globalThis.fixtureEvaluated === true}));`;
    const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', script]);
    expect(JSON.parse(stdout)).toEqual({ rejected: true, evaluated: false });
  });
});

it('共享库内部路径不能绕过共享协议重新内联框架', async () => {
  await fixture(async (root) => {
    await writeFile(
      path.join(root, 'node_modules/react/internal.js'),
      'export const internal = 7;',
    );
    await writeFile(
      path.join(root, 'src/ui/index.js'),
      "export { internal } from 'react/internal.js';",
    );
    await expect(exec(process.execPath, [builder, root])).rejects.toThrow(/react\/internal\.js/u);
  });
});

it('默认React导入映射到宿主同一实例，不复制CommonJS默认导出', async () => {
  await fixture(async (root) => {
    await writeFile(
      path.join(root, 'src/ui/index.js'),
      "import React from 'react'; export const instance = React;",
    );
    await exec(process.execPath, [builder, root]);
    const script = `import { installSharedUiRuntime } from ${JSON.stringify(runtimeUrl)};
      const react = {useState:()=>42};
      installSharedUiRuntime({react:{version:'19.2.8',exports:{...react,default:react}}});
      const plugin = await import(${JSON.stringify(pathToFileURL(path.join(root, 'dist/ui/bundle.js')).href)});
      console.log(JSON.stringify({same:plugin.instance===react}));`;
    const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', script]);
    expect(JSON.parse(stdout)).toEqual({ same: true });
  });
});

it('绕过裸导入的绝对路径框架副本也被真实构建图拒绝', async () => {
  await fixture(async (root) => {
    const implementation = path.join(root, 'node_modules/react/index.cjs');
    await writeFile(
      path.join(root, 'src/ui/index.js'),
      `import React from ${JSON.stringify(implementation)}; export const instance = React;`,
    );
    await expect(exec(process.execPath, [builder, root])).rejects.toThrow(/react/u);
  });
});
