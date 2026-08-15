import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createNodePathResolver } from '@/node';
import { WorkspaceBoundaryError } from '@/scope/errors';
import { resolveRealPath, resolveWithinWorkspace } from '@/scope/paths';

/**
 * `PathResolver` 的生产实现。
 *
 * 在它出现之前，`src/scope/` 的边界判定在**生产代码里根本无人能调用**——
 * 端口是必选注入的，而包内没有任何地方能造出一个实现。本节验证的正是这条接线：
 * 拿 `createNodePathResolver()` 直接喂给边界判定，软链绕过必须被拦住。
 */
let base = '';

beforeAll(() => {
  // macOS 的 tmpdir 自身是软链（/var → /private/var），基准目录先取真实路径，
  // 否则期望值和实现输出会差一个前缀，测的就不是被测的那件事。
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-node-resolver-')));
  fs.mkdirSync(path.join(base, 'ws', 'sub'), { recursive: true });
  fs.mkdirSync(path.join(base, 'secret'), { recursive: true });
  fs.writeFileSync(path.join(base, 'secret', 'key.txt'), 'secret');
  fs.symlinkSync(path.join(base, 'secret'), path.join(base, 'ws', 'escape'), 'dir');
  fs.symlinkSync(path.join(base, 'gone'), path.join(base, 'ws', 'dangling'), 'dir');
});

afterAll(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('node/createNodePathResolver', () => {
  it('两个端口都挂上了：realpath 与 readlink 均可调用', () => {
    const resolver = createNodePathResolver();

    expect(resolver.realpath(path.join(base, 'ws', 'sub'))).toBe(path.join(base, 'ws', 'sub'));
    expect(resolver.readlink(path.join(base, 'ws', 'escape'))).toBe(path.join(base, 'secret'));
  });

  it('软链按文件系统语义解析到真实目标', () => {
    const resolved = resolveRealPath(
      path.join(base, 'ws', 'escape', 'key.txt'),
      createNodePathResolver(),
    );

    expect(resolved).toBe(path.join(base, 'secret', 'key.txt'));
  });

  it('悬空软链按其目标解析，不退化为词法路径', () => {
    // readlink 端口是必选的，正因为这条：realpath 对悬空软链会失败，
    // 少了 readlink 就会把它当成"工作区内的普通目录"，成为经典越狱入口。
    const resolved = resolveRealPath(
      path.join(base, 'ws', 'dangling', 'x.txt'),
      createNodePathResolver(),
    );

    expect(resolved).toBe(path.join(base, 'gone', 'x.txt'));
  });

  it('尚不存在的尾段保留词法形式，新建文件的场景不被误拒', () => {
    const resolved = resolveRealPath(
      path.join(base, 'ws', 'sub', 'not-yet.txt'),
      createNodePathResolver(),
    );

    expect(resolved).toBe(path.join(base, 'ws', 'sub', 'not-yet.txt'));
  });

  it('直接接到工作区边界判定上：经软链穿出工作区被拒绝', () => {
    const resolver = createNodePathResolver();
    const workspace = path.join(base, 'ws');

    expect(resolveWithinWorkspace(workspace, 'sub/a.txt', resolver)).toBe(
      path.join(workspace, 'sub', 'a.txt'),
    );
    expect(() => resolveWithinWorkspace(workspace, 'escape/key.txt', resolver)).toThrow(
      WorkspaceBoundaryError,
    );
  });

  it('解析器对象被冻结，端口不可事后被替换成放行的实现', () => {
    const resolver = createNodePathResolver();

    expect(() => {
      (resolver as unknown as { realpath: (t: string) => string }).realpath = (t) => t;
    }).toThrow(TypeError);
    expect(resolver.realpath(path.join(base, 'ws', 'escape'))).toBe(path.join(base, 'secret'));
  });
});
