/**
 * 两个组合根对插件数据目录给出**同一个**判据。
 *
 * `dataDir(name)` 住在 core 的 AGENT_HOME 布局里，命令行与桌面宿主各自经
 * `createProcessContext` 拿到布局；这里各起一份真实进程上下文，断言：
 *
 * - 同一个名字在两边得到逐字节相同的路径，且等于改动前插件实际落盘的基线字面量；
 * - 非法段与平台保留名在两边同样 fail-closed。
 *
 * 任何一边自己另拼一套目录规则（或换掉布局），这条都会红。
 */
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { CORE_RESERVED_DATA_DIR_NAMES, type ProcessContext } from '@topos/core';

import { openProcess as openCliProcess } from '@cli/commands/runtime.js';
import { createHostProcessContext } from '@/host-process.js';

const homes: string[] = [];

afterEach(() => {
  for (const home of homes.splice(0)) {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

function makeHome(): string {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-data-dir-')));
  homes.push(home);
  return home;
}

function bothRoots(): {
  readonly home: string;
  readonly cli: ProcessContext;
  readonly host: ProcessContext;
} {
  const home = makeHome();
  return {
    home,
    cli: openCliProcess({ home, homedir: home, env: {} }),
    host: createHostProcessContext({ home, homedir: home }, () => {
      throw new Error('目录布局校验不应启动执行器。');
    }),
  };
}

function codeOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return (error as { readonly code?: unknown }).code;
  }
  return 'NOT_THROWN';
}

/** 改动前各插件实际落盘的用户层 / 工作区层目录名（基线快照）。 */
const USER_BASELINE = [
  'memory',
  'automation',
  'integrations',
  'skills',
  'connectors',
  'assistants',
  'channels',
] as const;
const WORKSPACE_BASELINE = ['memory', 'teams', 'agents', 'work', 'workflows', 'library'] as const;

describe('插件数据目录：命令行与桌面宿主同一判据', () => {
  it('用户层：两边逐字节相同，且等于基线字面量', () => {
    const { home, cli, host } = bothRoots();

    for (const name of USER_BASELINE) {
      const baseline = [home, 'users', 'local', name].join(path.sep);
      expect(cli.layout.user('local').dataDir(name)).toBe(baseline);
      expect(host.layout.user('local').dataDir(name)).toBe(baseline);
    }
  });

  it('工作区层：两边逐字节相同，且等于基线字面量', () => {
    const { home, cli, host } = bothRoots();

    for (const name of WORKSPACE_BASELINE) {
      const baseline = [home, 'users', 'local', 'workspaces', 'default', name].join(path.sep);
      expect(cli.layout.workspace('local', 'default').dataDir(name)).toBe(baseline);
      expect(host.layout.workspace('local', 'default').dataDir(name)).toBe(baseline);
    }
  });

  it('非法段与平台保留名在两边同样被拒绝', () => {
    const { cli, host } = bothRoots();
    const rejected = ['..', '/etc', 'a/b', 'a\\b', 'Security', ...CORE_RESERVED_DATA_DIR_NAMES];

    for (const name of rejected) {
      for (const context of [cli, host]) {
        expect(codeOf(() => context.layout.user('local').dataDir(name))).toBe(
          'INVALID_PATH_SEGMENT',
        );
        expect(codeOf(() => context.layout.workspace('local', 'default').dataDir(name))).toBe(
          'INVALID_PATH_SEGMENT',
        );
      }
    }
  });
});
