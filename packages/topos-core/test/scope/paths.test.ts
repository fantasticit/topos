import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createNodePathResolver } from '@/node';
import { WorkspaceBoundaryError, isScopeError } from '@/scope/errors';
import {
  type PathResolver,
  assertSafePathSegment,
  containsPath,
  isSafePathSegment,
  normalizeLexically,
  resolveRealPath,
  resolveWithinWorkspace,
  resolveWorkspaceRoot,
} from '@/scope/paths';

/**
 * 真实文件系统的解析器（即生产实现）。**故意不用 mock**：本节要验证的正是
 * 「文件系统语义」与「词法语义」的差异，mock 掉文件系统就等于把被测的那条边界抹掉了。
 */
const resolver: PathResolver = createNodePathResolver();

let base = '';

/**
 * 拼路径时**不能用 `path.join`**：它当场就把 `..` 折叠掉，
 * 被测代码根本见不到那一段，测的就成了空气。
 */
function rawJoin(...parts: readonly string[]): string {
  return parts.join(path.sep);
}

beforeAll(() => {
  // macOS 的 tmpdir 自身就是软链（/var → /private/var），基准目录必须先取真实路径，
  // 否则期望值会和实现的输出差一个前缀，测出来的就不是本节要测的东西。
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-scope-paths-')));
  fs.mkdirSync(path.join(base, 'real', 'deep'), { recursive: true });
  fs.symlinkSync(path.join(base, 'real', 'deep'), path.join(base, 'link'), 'dir');
});

afterAll(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('scope/paths 规范化顺序：先 realpath 再词法', () => {
  it('含 symlink/.. 的路径解析到软链目标的父目录，而非词法父目录', () => {
    // base/link → base/real/deep，因此 base/link/.. 的真实归宿是 base/real。
    // 若先做词法规范化，`link/..` 会被抵消成 base —— 那正是沙箱绕过的形态。
    const resolved = resolveWorkspaceRoot(rawJoin(base, 'link', '..'), { resolver });

    expect(resolved).toBe(path.join(base, 'real'));
    expect(resolved).not.toBe(base);
  });

  it('相对路径按基准目录解析，基准目录含软链时落到进程真实运行的目录', () => {
    const resolved = resolveWorkspaceRoot('..', { resolver, base: path.join(base, 'link') });

    expect(resolved).toBe(path.join(base, 'real'));
  });

  it('多级 ..：symlink 之后连续回退仍沿真实目录链上溯', () => {
    const resolved = resolveWorkspaceRoot(rawJoin(base, 'link', '..', '..'), { resolver });

    expect(resolved).toBe(base);
  });

  it('realpath 之后仍做词法规范化：去掉尾部分隔符与 . 段', () => {
    const withTrailing = resolveRealPath(`${path.join(base, 'real')}${path.sep}`, resolver);
    const withDot = resolveRealPath(rawJoin(base, 'real', '.', 'deep'), resolver);

    expect(withTrailing).toBe(path.join(base, 'real'));
    expect(withDot).toBe(path.join(base, 'real', 'deep'));
  });

  it('尾段尚不存在时不抛错，保留其词法路径（新建文件的场景）', () => {
    const resolved = resolveRealPath(path.join(base, 'link', 'not-yet', 'file.txt'), resolver);

    expect(resolved).toBe(path.join(base, 'real', 'deep', 'not-yet', 'file.txt'));
  });

  it('悬空软链按其目标解析，不被当成工作区内的普通目录', () => {
    // 悬空软链是绕过的经典入口：realpath 会失败，若因此退回词法路径，
    // 后续写入就会顺着软链穿到边界之外。
    fs.symlinkSync(path.join(base, 'gone'), path.join(base, 'dangling'), 'dir');

    const resolved = resolveRealPath(path.join(base, 'dangling', 'x.txt'), resolver);

    expect(resolved).toBe(path.join(base, 'gone', 'x.txt'));
  });

  it('readlink 是必选端口：少了它的解析器根本装配不出来', () => {
    // 这条由 tsc 强制。曾经 readlink 是可选的，缺省时悬空软链退化为词法路径——
    // 那等于默认关掉一类越狱防护，是 fail-open。下面这行一旦能编译过，
    // 说明端口又变回可选了，本测试即在 typecheck 阶段失败。
    // @ts-expect-error readlink 必选，缺它的对象不是合法的 PathResolver
    const crippled: PathResolver = { realpath: (target) => fs.realpathSync.native(target) };

    expect(crippled.realpath(base)).toBe(base);
  });

  it('软链成环时抛 SYMLINK_LOOP，而不是无限递归', () => {
    fs.symlinkSync(path.join(base, 'loop-b'), path.join(base, 'loop-a'), 'dir');
    fs.symlinkSync(path.join(base, 'loop-a'), path.join(base, 'loop-b'), 'dir');

    let caught: unknown = null;
    try {
      resolveRealPath(path.join(base, 'loop-a'), resolver);
    } catch (error) {
      caught = error;
    }

    expect(isScopeError(caught, 'SYMLINK_LOOP')).toBe(true);
  });

  it('相对路径与空串在没有基准时被拒绝，不静默按 cwd 猜', () => {
    expect(() => resolveRealPath('real/deep', resolver)).toThrow(/INVALID_PATH|绝对路径/);
    expect(() => resolveWorkspaceRoot('   ', { resolver })).toThrow(/INVALID_PATH|不能为空/);
  });
});

describe('scope/paths 词法规范化', () => {
  it.each([
    ['/a/b/', '/a/b'],
    ['/a/./b', '/a/b'],
    ['/a/b/../c', '/a/c'],
    ['/', '/'],
    ['/a//b', '/a/b'],
  ])('normalizeLexically(%s) === %s', (input, expected) => {
    expect(normalizeLexically(input)).toBe(expected);
  });

  it('空串不是合法路径', () => {
    expect(() => normalizeLexically('')).toThrow(/INVALID_PATH|不能为空/);
  });
});

describe('scope/paths 边界包含判定', () => {
  it('根自身在边界内，子路径在边界内', () => {
    expect(containsPath('/ws', '/ws')).toBe(true);
    expect(containsPath('/ws', '/ws/a/b.txt')).toBe(true);
    expect(containsPath('/ws/', '/ws/a')).toBe(true);
  });

  it('同前缀的兄弟目录不算在边界内', () => {
    // 纯字符串 startsWith 的经典漏洞：/ws-evil 以 /ws 开头，但它在边界之外。
    expect(containsPath('/ws', '/ws-evil/secret')).toBe(false);
    expect(containsPath('/ws', '/wsx')).toBe(false);
  });

  it('父目录与无关目录不在边界内', () => {
    expect(containsPath('/ws/files', '/ws')).toBe(false);
    expect(containsPath('/ws', '/etc/passwd')).toBe(false);
  });
});

describe('scope/paths 跨工作区解析被拒绝', () => {
  let workspaceA = '';
  let workspaceB = '';

  beforeAll(() => {
    workspaceA = path.join(base, 'ws-a');
    workspaceB = path.join(base, 'ws-b');
    fs.mkdirSync(path.join(workspaceA, 'sub'), { recursive: true });
    fs.mkdirSync(workspaceB, { recursive: true });
    fs.mkdirSync(path.join(base, 'ws-a-evil'), { recursive: true });
    fs.writeFileSync(path.join(workspaceB, 'secret.txt'), 'secret');
    fs.symlinkSync(workspaceB, path.join(workspaceA, 'escape'), 'dir');
  });

  it('工作区内的相对路径正常解析', () => {
    expect(resolveWithinWorkspace(workspaceA, 'sub/file.txt', resolver)).toBe(
      path.join(workspaceA, 'sub', 'file.txt'),
    );
    expect(resolveWithinWorkspace(workspaceA, '.', resolver)).toBe(workspaceA);
  });

  it('用 .. 跳到另一个工作区被拒绝', () => {
    expect(() => resolveWithinWorkspace(workspaceA, '../ws-b/secret.txt', resolver)).toThrow(
      WorkspaceBoundaryError,
    );
  });

  it('直接给出另一个工作区的绝对路径被拒绝', () => {
    expect(() => resolveWithinWorkspace(workspaceA, workspaceB, resolver)).toThrow(
      WorkspaceBoundaryError,
    );
  });

  it('经软链穿到另一个工作区被拒绝，且错误带出真实落点', () => {
    let caught: unknown = null;
    try {
      resolveWithinWorkspace(workspaceA, 'escape/secret.txt', resolver);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(WorkspaceBoundaryError);
    expect((caught as WorkspaceBoundaryError).resolved).toBe(path.join(workspaceB, 'secret.txt'));
    expect((caught as WorkspaceBoundaryError).workspaceRoot).toBe(workspaceA);
  });

  it('同前缀的兄弟工作区不被误判为在内', () => {
    expect(() => resolveWithinWorkspace(workspaceA, '../ws-a-evil', resolver)).toThrow(
      WorkspaceBoundaryError,
    );
  });
});

describe('scope/paths 路径段安全性', () => {
  it.each([
    ['ws-1', true],
    ['a b', true],
    ['..', false],
    ['.', false],
    ['', false],
    ['a/b', false],
    ['a\\b', false],
    [' a', false],
  ])('isSafePathSegment(%s) === %s', (value, expected) => {
    expect(isSafePathSegment(value)).toBe(expected);
  });

  it('非字符串不是合法路径段', () => {
    expect(isSafePathSegment(42)).toBe(false);
    expect(isSafePathSegment(null)).toBe(false);
  });

  it('断言版把非法段变成带标签的错误', () => {
    expect(() => assertSafePathSegment('..', 'workspaceId')).toThrow(/workspaceId/);
    expect(assertSafePathSegment('ws-1', 'workspaceId')).toBe('ws-1');
  });
});
