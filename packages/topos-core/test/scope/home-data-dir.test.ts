/**
 * 作用域数据目录 `dataDir(name)` 的契约。
 *
 * 这是插件在用户层 / 工作区层申请一块自有目录的**唯一**通用原语。三件事必须同时成立：
 *
 * 1. 物理路径就是 `<作用域目录>/<name>`，不加任何前缀——插件已经写在盘上的数据
 *    （例如 `users/<uid>/memory`、`workspaces/<wsid>/memory`）换到这条原语后必须逐字节同址；
 * 2. `name` 只能是一个小写路径段：`..`、绝对路径、分隔符、NUL、首尾空白一律拒绝；
 * 3. 平台自用的目录名（会话日志、对象库、治理目录……）一律拒绝——否则插件能直接
 *    读写会话日志，而「会话日志是唯一真相来源」当场作废。
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CORE_RESERVED_DATA_DIR_NAMES,
  SESSIONS_DIRNAME,
  createAgentHomeLayout,
} from '@/scope/home';

const root = path.join(path.sep, 'srv', 'topos');
const layout = createAgentHomeLayout(root);
const user = layout.user('u1');
const workspace = layout.workspace('u1', 'w1');

function codeOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return (error as { readonly code?: unknown }).code;
  }
  return 'NOT_THROWN';
}

describe('dataDir 物理路径', () => {
  it('用户层：<AGENT_HOME>/users/<uid>/<name>', () => {
    expect(user.dataDir('memory')).toBe(`${root}${path.sep}users${path.sep}u1${path.sep}memory`);
    expect(user.dataDir('example-data')).toBe(path.join(root, 'users', 'u1', 'example-data'));
  });

  it('工作区层：<AGENT_HOME>/users/<uid>/workspaces/<wsid>/<name>', () => {
    expect(workspace.dataDir('memory')).toBe(
      `${root}${path.sep}users${path.sep}u1${path.sep}workspaces${path.sep}w1${path.sep}memory`,
    );
    expect(workspace.dataDir('example-data')).toBe(path.join(workspace.dir, 'example-data'));
  });

  it('与旧的 Memory 专用字段逐字节同址（用户已有数据不搬家的证据）', () => {
    expect(user.dataDir('memory')).toBe(user.memoryDir);
    expect(workspace.dataDir('memory')).toBe(workspace.memory);
  });

  it('两层同名互不相干：用户层不会落进工作区，反之亦然', () => {
    expect(user.dataDir('memory')).not.toBe(workspace.dataDir('memory'));
    expect(path.dirname(user.dataDir('x'))).toBe(user.dir);
    expect(path.dirname(workspace.dataDir('x'))).toBe(workspace.dir);
  });
});

describe('dataDir 名字 fail-closed', () => {
  it.each([
    ['..', '父目录'],
    ['.', '当前目录'],
    ['', '空段'],
    ['a/b', '正斜杠'],
    ['a\\b', '反斜杠'],
    ['/etc', '绝对路径'],
    ['../users', '穿越'],
    ['a\0b', 'NUL'],
    [' memory', '首空白'],
    ['memory ', '尾空白'],
    ['Memory', '大写：大小写不敏感的文件系统上会与小写同址'],
    ['memory.', '尾点：Windows 会吞掉它'],
    ['-memory', '以连字符起头：会被命令行当成选项'],
  ])('非法段 %j（%s）在两层都被拒绝', (bad) => {
    expect(codeOf(() => user.dataDir(bad))).toBe('INVALID_PATH_SEGMENT');
    expect(codeOf(() => workspace.dataDir(bad))).toBe('INVALID_PATH_SEGMENT');
  });

  it('非字符串被拒绝', () => {
    expect(codeOf(() => user.dataDir(undefined as unknown as string))).toBe('INVALID_PATH_SEGMENT');
  });

  it.each([...CORE_RESERVED_DATA_DIR_NAMES])('平台保留名 %j 在两层都被拒绝', (reserved) => {
    expect(codeOf(() => user.dataDir(reserved))).toBe('INVALID_PATH_SEGMENT');
    expect(codeOf(() => workspace.dataDir(reserved))).toBe('INVALID_PATH_SEGMENT');
  });

  it('保留表覆盖会话日志（含现行与上一代目录）、对象库与治理目录', () => {
    expect(CORE_RESERVED_DATA_DIR_NAMES).toEqual(
      expect.arrayContaining([SESSIONS_DIRNAME, 'sessions', 'blobs', 'security', 'files']),
    );
  });

  it('core 自己在两层布局里占用的每一个名字都在保留表里（布局加目录不加保留会红）', () => {
    const occupied = [user, workspace].flatMap((paths) =>
      Object.entries(paths)
        .filter(([key, value]) => key !== 'dir' && typeof value === 'string')
        .map(([, value]) => path.relative(paths.dir, value as string))
        // 插件专用的旧字段（C2 删除）不是平台自用名，`dataDir` 必须能拿到它。
        .filter((name) => !['memory', 'teams'].includes(name)),
    );

    expect(occupied.length).toBeGreaterThan(0);
    for (const name of occupied) {
      expect(CORE_RESERVED_DATA_DIR_NAMES).toContain(name);
    }
  });

  it('保留表只列平台自用名，不含任何插件的目录名', () => {
    expect(CORE_RESERVED_DATA_DIR_NAMES).not.toContain('memory');
    expect(CORE_RESERVED_DATA_DIR_NAMES).not.toContain('teams');
  });
});
