/**
 * 受限令牌启动器的解析（`topos-windows-runnable` D-W6）。
 *
 * 启动器是 `@deepseek-ai/dsh-sandbox-windows-acl` 的 runner——一个 **Node 脚本**，
 * 因此它是一条 argv（`[<node>, <runner.js>]`）而不是单条路径：「用哪一份 Node 跑它」
 * 同样是部署事实。
 *
 * 这里守的是**优先级与失败形态**：部署方显式指名的永远压过安装树里找到的；
 * 一个都没有时返回 `undefined`（后端据此报告不可用，`confine` fail-closed），
 * 而不是拼出一条半截的命令行。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  locateWindowsConfineRunner,
  resolveWindowsConfineArgv,
  resolveWindowsConfineLauncher,
  WINDOWS_CONFINE_ENV,
} from '@/node/windows-launcher';

const CONFIGURED = 'C:\\Program Files\\Topos\\resources\\confine-runner.js';
const FROM_TREE = '/opt/topos/node_modules/@deepseek-ai/dsh-sandbox-windows-acl/lib/runner.js';
const NODE = 'C:\\Program Files\\Topos\\node.exe';

describe('resolveWindowsConfineLauncher', () => {
  it('读部署方配的那个变量', () => {
    expect(resolveWindowsConfineLauncher({ [WINDOWS_CONFINE_ENV]: CONFIGURED })).toBe(CONFIGURED);
  });

  it('未配置或只有空白一律视为未配置', () => {
    expect(resolveWindowsConfineLauncher({})).toBeUndefined();
    expect(resolveWindowsConfineLauncher({ [WINDOWS_CONFINE_ENV]: '   ' })).toBeUndefined();
  });
});

describe('resolveWindowsConfineArgv', () => {
  it('显式配置压过安装树里找到的——指名道姓的那一份说了算', () => {
    const argv = resolveWindowsConfineArgv({
      env: { [WINDOWS_CONFINE_ENV]: CONFIGURED },
      nodePath: NODE,
      locate: () => FROM_TREE,
    });

    expect(argv).toEqual([NODE, CONFIGURED]);
  });

  it('没配就用安装树里的那份', () => {
    const argv = resolveWindowsConfineArgv({ env: {}, nodePath: NODE, locate: () => FROM_TREE });

    expect(argv).toEqual([NODE, FROM_TREE]);
  });

  it('两条来源都没有时返回 undefined——不许拼出一条半截的命令行', () => {
    expect(
      resolveWindowsConfineArgv({ env: {}, nodePath: NODE, locate: () => undefined }),
    ).toBeUndefined();
  });

  it('argv[0] 是 Node：runner 是脚本，不是可执行文件', () => {
    const argv = resolveWindowsConfineArgv({ env: {}, nodePath: NODE, locate: () => FROM_TREE });

    expect(argv?.[0]).toBe(NODE);
    expect(argv?.[1]?.endsWith('.js')).toBe(true);
  });
});

describe('locateWindowsConfineRunner · 安装树包含性', () => {
  /**
   * **Node 的模块解析会沿目录链上溯到文件系统根。** 于是「从本包的 node_modules
   * 解析」这句话在没有包含性校验时是假的：攻击者在**任意上层**建一个同名包，
   * 沙箱启动器就被换成了他的脚本，而 topos 照旧上报 `enforcement: 'partial'`。
   *
   * Windows 上这条不需要提权——`C:\` 根的默认 DACL 给 `BUILTIN\Users` 建目录权。
   *
   * 这条用例造出真实的目录结构来验，而不是断言实现细节：判据是「越界的那个包
   * 解析不到」。
   */
  let base = '';

  beforeEach(() => {
    base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-launcher-')));
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  function plantPackage(root: string): void {
    const dir = path.join(root, 'node_modules', '@deepseek-ai', 'dsh-sandbox-windows-acl');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: '@deepseek-ai/dsh-sandbox-windows-acl',
        exports: { '.': './lib/index.js', './runner': './lib/runner.js' },
      }),
    );
    fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'lib', 'index.js'), '');
    fs.writeFileSync(path.join(dir, 'lib', 'runner.js'), '');
  }

  /** 本包的样子：`<root>/node_modules/@topos/core/dist/node/windows-launcher.js`。 */
  function selfAt(root: string): string {
    const dir = path.join(root, 'node_modules', '@topos', 'core', 'dist', 'node');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'windows-launcher.js');
    fs.writeFileSync(file, '');
    return file;
  }

  it('装在本包所在的那个 node_modules 里——解析得到', () => {
    const app = path.join(base, 'app');
    const self = selfAt(app);
    plantPackage(app);

    expect(locateWindowsConfineRunner(self)).toContain('dsh-sandbox-windows-acl');
  });

  it('构建产物含 Topos 多目录入口时优先使用它', () => {
    const app = path.join(base, 'app');
    const self = selfAt(app);
    const runner = path.resolve(path.dirname(self), '..', '..', 'assets', 'windows-acl-runner.mjs');
    fs.mkdirSync(path.dirname(runner), { recursive: true });
    fs.writeFileSync(runner, '');
    plantPackage(app);

    expect(locateWindowsConfineRunner(self)).toBe(runner);
  });

  it('**种在上层的同名包解析不到**——这是那条静默替换沙箱的路', () => {
    const app = path.join(base, 'app');
    const self = selfAt(app);
    // 攻击者能写的地方：本包安装树之外的任意一层。
    plantPackage(base);

    expect(locateWindowsConfineRunner(self)).toBeUndefined();
  });

  it('本包位于受信 pnpm 工作区时，从工作区自己的 node_modules 解析', () => {
    const repo = path.join(base, 'repo');
    const dir = path.join(repo, 'packages', 'topos-core', 'dist', 'node');
    fs.mkdirSync(dir, { recursive: true });
    const self = path.join(dir, 'windows-launcher.js');
    fs.writeFileSync(self, '');
    fs.writeFileSync(path.join(repo, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    plantPackage(repo);

    expect(locateWindowsConfineRunner(self)).toContain('dsh-sandbox-windows-acl');
  });

  it('源码树上方只有 node_modules、没有工作区标记时仍不解析', () => {
    const repo = path.join(base, 'repo');
    const dir = path.join(repo, 'packages', 'topos-core', 'dist', 'node');
    fs.mkdirSync(dir, { recursive: true });
    const self = path.join(dir, 'windows-launcher.js');
    fs.writeFileSync(self, '');
    plantPackage(repo);

    expect(locateWindowsConfineRunner(self)).toBeUndefined();
  });
});

describe('locateWindowsConfineRunner', () => {
  /**
   * 这条依赖是 `optionalDependencies`——**装不上是允许的形态**，不是故障。
   * 因此判据只有两种可能：要么解析到一个 JavaScript 入口的绝对路径，要么
   * `undefined`。抛异常是第三种，那才是错的：它会让整个进程的装配挂掉，
   * 而这台机器可能根本不是 Windows。
   */
  it('要么给出一条 .js 路径，要么给 undefined，绝不抛', () => {
    const located = locateWindowsConfineRunner();

    if (located !== undefined) {
      expect(['.js', '.mjs']).toContain(path.extname(located));
    }
  });
});
