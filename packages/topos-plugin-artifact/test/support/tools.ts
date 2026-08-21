/*
 * **core 的夹具的一份副本**（源头：`packages/topos-core/test/tools/support.ts`，
 * 只留了产物工具用得上的那一半——沙箱与运行器的替身留在 core，那边才有人用）。
 *
 * 为什么是副本而不是引过去：core 的夹具用 `@/` 指自己的 `src`，而本包的 `@/` 指本包的
 * `src`——**一个别名不可能同时指两个包**。vitest 的解析能凑合，`tsc` 不能。
 *
 * **代价如实说**：源头变了这份副本会漂移，而没有任何东西会报错。这笔账记在
 * `openspec/changes/topos-pluggable-core/tasks.md` 的「收口后新增的账」里，**还在变大**。
 */
/**
 * 工具面测试的共用夹具。
 *
 * 两条原则：
 *
 *  1. **文件系统用真的**。工具面要守的边界（工作区根、软链、`..`）恰恰是文件系统
 *     语义与词法语义的差异，把文件系统 mock 掉就等于把被测的那条边界抹掉。
 *  2. **进程与沙箱用替身**。「沙箱报告 partial」「运行器没起来」这类主机形态在真机上
 *     不可复现，只有替身能确定地造出来；需要真进程的用例另行显式启动。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createNodePathResolver } from '@core/node/path-resolver';
import { createNodeWorkspaceFs } from '@core/node/workspace-fs';
import { createLocalBlobStore } from '@core/store';
import { createReadLedger } from '@core/tools/ledger';
import type { ToolContext } from '@core/tools/types';

export interface Fixture {
  /** 临时区根：工作区与对象库都在它下面，清理一次全带走。 */
  readonly base: string;
  /** 工作区根（已解析的真实路径）。 */
  readonly root: string;
  readonly ctx: ToolContext;
  /** 在工作区内写一个文件，返回绝对路径。 */
  file(relative: string, contents: string): string;
  /** 读工作区内的文件（绕过工具，用来断言磁盘上真实发生了什么）。 */
  disk(relative: string): string;
  exists(relative: string): boolean;
  /** 删掉工作区内的文件（造出"用户把交付目录里那份删了"这种局面）。 */
  remove(relative: string): void;
  cleanup(): void;
}

/**
 * `mkdtemp` 之后必须再 realpath：macOS 的 tmpdir 自身是软链（`/var` → `/private/var`），
 * 不解析的话工作区根与工具解析出来的路径差一个前缀，边界断言测的就不是边界了。
 */
export function makeFixture(name: string): Fixture {
  const base = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), `topos-tools-${name}-`)),
  );
  const root = path.join(base, 'ws');
  fs.mkdirSync(root, { recursive: true });

  const ctx: ToolContext = {
    // 对象库刻意放在工作区**之外**：它是 AGENT_HOME 的东西，落进工作区会被
    // Glob 之类的工具当成用户文件列出来。
    blobs: createLocalBlobStore({ root: path.join(base, 'blobs') }),
    fs: createNodeWorkspaceFs(),
    ledger: createReadLedger(),
    policy: { mode: 'workspace-write', workspaceRoot: root },
    resolver: createNodePathResolver(),
  };

  return {
    base,
    root,
    ctx,
    file(relative: string, contents: string): string {
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
      return target;
    },
    disk: (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8'),
    exists: (relative: string) => fs.existsSync(path.join(root, relative)),
    remove: (relative: string) => fs.rmSync(path.join(root, relative), { force: true }),
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}
